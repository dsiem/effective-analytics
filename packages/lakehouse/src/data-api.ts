import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpServerRequest } from "effect/http";
import { InvalidRequest } from "@effective-analytics/workbench-core/errors";
import {
  permissionDenied,
  unavailable,
  UpstreamError,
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

/** Forward the authenticated Apps request by default. Only select a CLI
 * profile explicitly on a single-user loopback development server. */
export const connect = Effect.fn(function* (
  endpoint: string,
  {
    schema = "public",
    localProfile,
  }: { readonly schema?: string; readonly localProfile?: string } = {},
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
  return {
    /** Declare a server-selected function. Input codecs encode named SQL arguments. */
    rpc<Output, Input = void>(
      name: string,
      {
        input,
        output,
      }: {
        readonly input?: Schema.Codec<Input, Schema.JsonObject>;
        readonly output: Schema.Decoder<Output>;
      },
    ) {
      const encode = input && Schema.encodeEffect(input);
      const decode = Schema.decodeUnknownEffect(output);
      return (
        value: Input,
      ): Effect.Effect<Output, RpcError, HttpServerRequest.HttpServerRequest> =>
        Effect.gen(function* () {
          if (!identifier.test(name))
            return yield* unavailable(
              "workspace",
              "Invalid Data API function name.",
            );
          const args = encode
            ? yield* encode(value).pipe(Effect.mapError(invalidInput))
            : {};
          if (!isJsonObject(args)) return yield* invalidInput();
          const token =
            developer ??
            (yield* forwardedUser(
              (yield* HttpServerRequest.HttpServerRequest).headers,
            )).token;
          const response = yield* Effect.flatMap(
            HttpClient.HttpClient,
            (client) =>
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
    },
  };
});
