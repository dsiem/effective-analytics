import { Context, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpServerRequest } from "effect/http";
import {
  type AccessToken,
  type AppCredentials,
  appToken,
  cliToken,
} from "./credentials.js";
import {
  type PermissionDenied,
  permissionDenied,
  unavailable,
} from "./errors.js";
import { transport } from "./transport.js";

export type ProxyHeaders = Readonly<
  Record<string, string | readonly string[] | undefined>
>;
export type Principal = "app" | `user:${string}`;

interface Session {
  readonly instance: symbol;
  readonly principal: Principal;
  readonly token: AccessToken;
}
const sessionKey = Symbol("Workspace.session");

export class Workspace extends Context.Service<
  Workspace,
  ReturnType<typeof transport> & {
    readonly [sessionKey]?: Session;
    readonly host: string;
    readonly principal: Principal;
    readonly accessToken: AccessToken;
  }
>()("@effective-analytics/databricks-workspace/Workspace") {}

// A client or SQL page can outlive a request. Capture only the owner and
// resolve the current request's credential on every authenticated operation.
const tokenFor = (instance: symbol, principal: Principal): AccessToken =>
  Effect.flatMap(Effect.serviceOption(Workspace), (current) => {
    const session = Option.getOrUndefined(current)?.[sessionKey];
    return session?.instance === instance && session.principal === principal
      ? session.token
      : Effect.fail(permissionDenied("Workspace identity changed."));
  });

/** Read only the user ID overwritten by trusted Apps ingress. No delegation required. */
export const forwardedUserId = (
  headers: ProxyHeaders,
): Effect.Effect<string, PermissionDenied> => {
  const id = headers["x-forwarded-user"];
  return typeof id === "string" && id && !/[\s,\p{Cc}]/u.test(id)
    ? Effect.succeed(id)
    : Effect.fail(permissionDenied("A single proxy user ID is required."));
};

const forwardedUser = (headers: ProxyHeaders) => {
  const userId = forwardedUserId(headers);
  const value = headers["x-forwarded-access-token"];
  if (typeof value !== "string" || !/^[A-Za-z0-9._~+/-]+=*$/.test(value))
    return Effect.fail(
      permissionDenied("A proxy user ID and access token are required."),
    );
  const token = Effect.succeed(Redacted.make(value));
  return Effect.map(userId, (id) => ({ id, token }));
};

export const workspaceOrigin = (value: string) => {
  const url = URL.parse(value.includes("://") ? value : `https://${value}`);
  return url &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash
    ? url.origin
    : undefined;
};

/** Bind a trusted service origin once. Resolve the viewer on every request. */
export const viewerRequest = Effect.fn(function* (
  origin: string,
  localProfile?: string,
) {
  const host = workspaceOrigin(origin);
  if (!host)
    return yield* unavailable("workspace", "Expected an HTTPS service origin.");
  const developer =
    localProfile === undefined ? undefined : yield* cliToken(localProfile);
  return Effect.fn(function* (
    path: string,
    method: "GET" | "POST",
    body?: unknown,
  ) {
    const token =
      developer ??
      (yield* forwardedUser(
        (yield* HttpServerRequest.HttpServerRequest).headers,
      )).token;
    return yield* Effect.flatMap(HttpClient.HttpClient, (client) =>
      transport(host, token, client).request(path, method, body),
    ).pipe(Effect.provide(FetchHttpClient.layer));
  });
});

/** Construct once per workspace. Supply a fresh user layer for each request. */
export const workspace = (host: string) => {
  const instance = Symbol();
  const origin = workspaceOrigin(host);
  const connect = (session: Session) => {
    const { principal } = session;
    const accessToken = tokenFor(session.instance, principal);
    return Effect.map(HttpClient.HttpClient, (client) =>
      Workspace.of({
        [sessionKey]: session,
        host: origin ?? "",
        principal,
        accessToken,
        ...transport(origin ?? "", accessToken, client),
      }),
    );
  };
  const layer = <E>(
    build: Effect.Effect<typeof Workspace.Service, E, HttpClient.HttpClient>,
  ) =>
    Layer.effect(Workspace, build).pipe(Layer.provide(FetchHttpClient.layer));
  const invalid = unavailable(
    "workspace",
    "Expected an HTTPS workspace origin.",
  );
  const viewer = (headers: ProxyHeaders) => {
    // Capture both values now. Never re-read the caller's headers at execution.
    const session = forwardedUser(headers);
    return Effect.gen(function* () {
      if (!origin) return yield* invalid;
      const { id, token } = yield* session;
      return {
        id,
        client: connect({ instance, principal: `user:${id}`, token }),
      };
    });
  };
  return {
    asApp: (credentials: AppCredentials) =>
      layer(
        Effect.gen(function* () {
          if (!origin && host) return yield* invalid;
          const token = yield* appToken(origin ?? "", credentials);
          return yield* connect({
            instance: Symbol(),
            principal: "app",
            token,
          });
        }),
      ),
    /** Only use headers overwritten by a trusted Databricks Apps proxy. */
    asUser: (headers: ProxyHeaders) =>
      layer(Effect.flatMap(viewer(headers), ({ client }) => client)),
    /** Run with the proxy user ID and the matching delegated workspace. */
    withViewer: (headers: ProxyHeaders) => {
      const current = viewer(headers);
      return <A, E, R>(run: (userId: string) => Effect.Effect<A, E, R>) =>
        Effect.flatMap(current, ({ id, client }) =>
          Effect.suspend(() => run(id)).pipe(Effect.provide(layer(client))),
        );
    },
  };
};
