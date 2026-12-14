import { Context, Effect, Layer, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import {
  InvalidRequest,
  permissionDenied,
  unavailable,
  type ServiceUnavailable,
  UpstreamError,
  type WorkspaceRequestError,
  viewerRequest,
} from "@effective-analytics/databricks-workspace";

export type MethodError = WorkspaceRequestError | InvalidRequest;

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
  const request = yield* viewerRequest(url.origin, localProfile);
  const base = url.pathname.replace(/\/$/, "");
  return (name: string, args: Schema.JsonObject) =>
    request(`${base}/${schema}/rpc/${name}`, "POST", args).pipe(
      Effect.mapError((error) =>
        error._tag === "UpstreamError" &&
        (error.upstreamStatus === 401 || error.upstreamStatus === 403)
          ? permissionDenied("Lakebase access denied.")
          : error,
      ),
    );
});

class Database extends Context.Service<
  Database,
  Effect.Success<ReturnType<typeof connect>>
>()("@effective-analytics/databricks-lakebase/Lakebase") {}

export type { Database };

export const layer = (endpoint: string, options?: Options) =>
  Layer.effect(Database, connect(endpoint, options));

type Bound<Input, Output> = (
  value: Input,
) => Effect.Effect<Output, MethodError, HttpServerRequest.HttpServerRequest>;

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

/**
 * Bind a PostgreSQL function once. Each call uses the current request's viewer.
 * Object fields become named SQL arguments. Set `parameter` to send the entire
 * encoded input as one argument, or omit `input` for a zero-argument method.
 */
export function method<Output>(
  name: string,
  options: {
    readonly input?: never;
    readonly parameter?: never;
    readonly output: Schema.Decoder<Output>;
  },
): Declaration<void, Output>;
export function method<Input, Output>(
  name: string,
  options: Arguments<Input> & {
    readonly output: Schema.Decoder<Output>;
  },
): Declaration<Input, Output>;
export function method<Input, Output>(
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
