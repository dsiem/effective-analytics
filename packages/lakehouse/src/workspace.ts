import { createHmac, randomBytes, randomUUID } from "node:crypto";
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

interface Session {
  readonly instance: symbol;
  readonly cacheScope: string;
  readonly principal: Principal;
  readonly token: AccessToken;
  readonly credential?: string;
}
const sessionKey = Symbol("Workspace.session");
const digestKey = randomBytes(32);

export class Workspace extends Context.Service<
  Workspace,
  ReturnType<typeof transport> & {
    readonly [sessionKey]?: Session;
    readonly host: string;
    readonly principal: Principal;
    readonly accessToken: AccessToken;
  }
>()("@effective-analytics/lakehouse/Workspace") {}

// Keep credentials out of cache keys. A factory shares its namespace across
// viewer requests, while each app layer owns a separate credential source.
export const queryOwner = Workspace.use((current) => {
  const session = current[sessionKey];
  return session
    ? Effect.succeed({
        instance: session.instance,
        principal: session.principal,
        credential: session.credential,
      })
    : Effect.fail(permissionDenied("Workspace identity required."));
});

// Only explicitly named viewer factories share a partition across restarts.
// App credentials can be refreshed or resolved from a changing CLI profile,
// so an acquired app layer always keeps its own random partition.
export const persistentOwner = (key: Buffer) =>
  Workspace.use((current) =>
    Effect.gen(function* () {
      const session = current[sessionKey];
      if (!session)
        return yield* permissionDenied("Workspace identity required.");
      const digest = createHmac("sha256", key).update(
        JSON.stringify([current.host, session.cacheScope, session.principal]),
      );
      if (session.principal !== "app") {
        const token = yield* session.token.pipe(
          Effect.mapError(() =>
            permissionDenied("Workspace identity required."),
          ),
        );
        digest.update(Redacted.value(token));
      }
      return digest.digest("hex");
    }),
  );

// A client or SQL page can outlive a request. Capture only the owner and
// resolve the current request's credential on every authenticated operation.
const tokenFor = (instance: symbol, principal: Principal): AccessToken =>
  Effect.flatMap(Effect.serviceOption(Workspace), (current) => {
    const session = Option.getOrUndefined(current)?.[sessionKey];
    return session?.instance === instance && session.principal === principal
      ? session.token
      : Effect.fail(permissionDenied("Workspace identity changed."));
  });

const fromProxy = (
  instance: symbol,
  cacheScope: string,
  headers: ProxyHeaders,
) => {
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
    cacheScope,
    principal: `user:${id}`,
    // A replacement token can carry narrower scopes for the same viewer.
    credential: createHmac("sha256", digestKey).update(token).digest("hex"),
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
export const workspace = (host: string, cacheScope?: string) => {
  const partition = cacheScope?.trim() ? cacheScope : randomUUID();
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
            cacheScope: randomUUID(),
            principal: "app",
            token,
          });
        }),
      ),
    /** Only use headers overwritten by a trusted Databricks Apps proxy. */
    asUser: (headers: ProxyHeaders) => {
      const session = fromProxy(instance, partition, headers);
      return layer(
        Effect.gen(function* () {
          if (!origin) return yield* invalid;
          return yield* connect(yield* session);
        }),
      );
    },
  };
};
