import { Context, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import {
  type AccessToken,
  type AppCredentials,
  appToken,
} from "./credentials.js";
import { permissionDenied, unavailable } from "./errors.js";
import { transport } from "./transport.js";

export type ProxyHeaders = Readonly<
  Record<string, string | readonly string[] | undefined>
>;
export type Principal = "app" | `user:${string}`;

export class Workspace extends Context.Service<
  Workspace,
  ReturnType<typeof transport> & {
    readonly host: string;
    readonly principal: Principal;
    readonly accessToken: AccessToken;
  }
>()("@effective-analytics/lakehouse/Workspace") {}

interface Session {
  readonly instance: symbol;
  readonly principal: Principal;
  readonly token: AccessToken;
}
const Current = Context.Service<Session>(
  "@effective-analytics/lakehouse/Current",
);

// A client or SQL page can outlive a request. Capture only the owner and
// resolve the current request's credential on every authenticated operation.
const tokenFor = (
  instance: symbol,
  principal: Principal,
  app?: AccessToken,
): AccessToken =>
  Effect.flatMap(Effect.serviceOption(Current), (session) => {
    // Background app services can run without an HTTP request.
    if (Option.isNone(session) && app) return app;
    if (
      Option.isSome(session) &&
      session.value.instance === instance &&
      session.value.principal === principal
    )
      return session.value.token;
    return Effect.fail(permissionDenied("Workspace identity changed."));
  });

const fromProxy = (instance: symbol, headers: ProxyHeaders) => {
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
  return Effect.succeed<Session>({
    instance,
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

/** Construct once per workspace. Supply a fresh user layer for each request. */
export const workspace = (host: string) => {
  const instance = Symbol();
  const origin = workspaceOrigin(host);
  const connect = (session: Session) => {
    const { principal } = session;
    const accessToken = tokenFor(
      session.instance,
      principal,
      principal === "app" ? session.token : undefined,
    );
    return Effect.map(HttpClient.HttpClient, (client) =>
      Context.make(Workspace, {
        host: origin ?? "",
        principal,
        accessToken,
        ...transport(origin ?? "", accessToken, client),
      }).pipe(Context.add(Current, session)),
    );
  };
  const layer = <E>(
    build: Effect.Effect<Context.Context<Workspace>, E, HttpClient.HttpClient>,
  ) => Layer.effectContext(build).pipe(Layer.provide(FetchHttpClient.layer));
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
      const session = fromProxy(instance, headers);
      return layer(
        Effect.gen(function* () {
          if (!origin) return yield* invalid;
          return yield* connect(yield* session);
        }),
      );
    },
  };
};
