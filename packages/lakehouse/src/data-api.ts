import { Context, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpServerRequest } from "effect/http";
import { InvalidRequest } from "@effective-analytics/workbench-core/errors";
import {
  permissionDenied,
  unavailable,
  UpstreamError,
  type ServiceUnavailable,
  type WorkspaceRequestError,
} from "./errors.js";
import { forwardedUser } from "./workspace.js";
import { cliToken } from "./credentials.js";
import { transport } from "./transport.js";

export type RpcError = WorkspaceRequestError | InvalidRequest;

const invalidInput = () =>
  new InvalidRequest({ message: "Invalid Lakebase function arguments." });
const isJsonObject = Schema.is(Schema.JsonObject);

const databaseHost =
  /^[a-z0-9-]+\.database\.[a-z0-9-]+\.(?:(?:cloud|gcp)\.databricks\.com|azuredatabricks\.net)$/;
const identifier = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

interface Options {
  readonly schema?: string;
  readonly localProfile?: string;
}

/** Forward the authenticated Apps request by default. Only select a CLI
 * profile explicitly on a single-user loopback development server. */
const connect = Effect.fn(function* (
  endpoint: string,
  { schema = "public", localProfile }: Options = {},
) {
  if (!identifier.test(schema))
    return yield* unavailable("workspace", "Invalid Data API schema name.");
  const url = URL.parse(endpoint);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !databaseHost.test(url.hostname) ||
    !/^\/api\/2\.0\/workspace\/\d+\/rest\/[\w-]+\/?$/.test(url.pathname)
  )
    return yield* unavailable("workspace", "Expected a Lakebase Data API URL.");
  const developer =
    localProfile === undefined ? undefined : yield* cliToken(localProfile);
  const base = url.pathname.replace(/\/$/, "");
  return Effect.fn(function* (name: string, args: Schema.JsonObject) {
    const token =
      developer ??
      (yield* forwardedUser(
        (yield* HttpServerRequest.HttpServerRequest).headers,
      )).token;
    return yield* Effect.flatMap(HttpClient.HttpClient, (client) =>
      transport(url.origin, token, client).request(
        `${base}/${schema}/rpc/${name}`,
        "POST",
        args,
      ),
    ).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.mapError((error) =>
        error._tag === "UpstreamError" &&
        (error.upstreamStatus === 401 || error.upstreamStatus === 403)
          ? permissionDenied("Lakebase access denied.")
          : error,
      ),
    );
  });
});

class Database extends Context.Service<
  Database,
  Effect.Success<ReturnType<typeof connect>>
>()("@effective-analytics/lakehouse/DataApi") {}

export type { Database };

export const layer = (endpoint: string, options?: Options) =>
  Layer.effect(Database, connect(endpoint, options));

type Bound<Input, Output> = (
  value: Input,
) => Effect.Effect<Output, RpcError, HttpServerRequest.HttpServerRequest>;

type Declaration<Input, Output> = Effect.Effect<
  Bound<Input, Output>,
  ServiceUnavailable<"workspace">,
  Database
>;

type Arguments<Input> =
  | {
      readonly input: Schema.Codec<Input, Schema.JsonObject>;
      readonly parameter?: never;
    }
  | {
      readonly input: Schema.Codec<Input, Schema.Json>;
      readonly parameter: string;
    };

/** Bind a server-declared function once. Its viewer is resolved each time the method runs. */
export function rpc<Output>(
  name: string,
  options: {
    readonly input?: never;
    readonly parameter?: never;
    readonly output: Schema.Decoder<Output>;
  },
): Declaration<void, Output>;
export function rpc<Input, Output>(
  name: string,
  options: Arguments<Input> & {
    readonly output: Schema.Decoder<Output>;
  },
): Declaration<Input, Output>;
export function rpc<Input, Output>(
  name: string,
  {
    input,
    parameter,
    output,
  }: {
    readonly input?: Schema.Codec<Input, Schema.Json>;
    readonly parameter?: string;
    readonly output: Schema.Decoder<Output>;
  },
): Declaration<Input, Output> {
  const encode = input && Schema.encodeEffect(input);
  const decode = Schema.decodeUnknownEffect(output);
  return Effect.gen(function* () {
    if (
      !identifier.test(name) ||
      (parameter !== undefined && !identifier.test(parameter))
    )
      return yield* unavailable(
        "workspace",
        "Invalid Data API function or parameter name.",
      );
    const call = yield* Database;
    return Effect.fn(function* (value: Input) {
      const encoded = encode
        ? yield* encode(value).pipe(Effect.mapError(invalidInput))
        : {};
      const args = parameter === undefined ? encoded : { [parameter]: encoded };
      if (!isJsonObject(args)) return yield* invalidInput();
      const response = yield* call(name, args);
      return yield* decode(response).pipe(
        Effect.mapError(
          () =>
            new UpstreamError({
              service: "workspace",
              message: "Unexpected Lakebase function result.",
            }),
        ),
      );
    });
  });
}
