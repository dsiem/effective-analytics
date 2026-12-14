import { Context, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpServerRequest } from "effect/http";
import {
  type AccessToken,
  type AppCredentials,
  appToken,
  cliToken,
} from "./credentials.js";
import {
  permissionDenied,
  unavailable,
} from "@effective-analytics/service-contracts/errors";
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

const forwardedUser = (headers: ProxyHeaders) => {
  const id = headers["x-forwarded-user"];
  const token = headers["x-forwarded-access-token"];
  if (
    typeof id !== "string" ||
    !id ||
    /[\s,\p{Cc}]/u.test(id) ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(token)
  )
    return Effect.fail(
      permissionDenied("A proxy user ID and access token are required."),
    );
  return Effect.succeed<Omit<Session, "instance">>({
    principal: `user:${id}`,
    token: Effect.succeed(Redacted.make(token)),
  });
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
    asUser: (headers: ProxyHeaders) => {
      const session = forwardedUser(headers);
      return layer(
        Effect.gen(function* () {
          if (!origin) return yield* invalid;
          return yield* connect({ instance, ...(yield* session) });
        }),
      );
    },
  };
};
