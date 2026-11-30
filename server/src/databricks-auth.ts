import { Config, Effect, Option, Redacted, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { permissionDenied } from "./errors.js";

const mode = Schema.Literals(["app", "user"]);
export type AuthMode = typeof mode.Type;
const binding = mode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("app")));
const modes = Schema.fromJsonString(
  Schema.Struct({
    metadata: binding,
    overview: binding,
    trips: binding,
    tripDetails: binding,
    tripMap: binding,
    analysisJob: binding,
    analysisReport: binding,
    genieChat: binding,
    genieAgent: binding,
    genieDownload: binding,
    savedViews: binding,
    tripComments: binding,
  }),
);

export const authModes = Config.String("DATABRICKS_AUTH_MODES").pipe(
  Config.withDefault("{}"),
  Config.mapEffect((json) =>
    Schema.decodeUnknownEffect(modes)(json, { onExcessProperty: "error" }).pipe(
      Effect.mapError((cause) => new Config.ConfigError(cause)),
    ),
  ),
);

// These headers are set by the trusted Databricks Apps proxy. Read them at
// execution time so a later request (including a cursor read) uses its own token.
export const currentDatabricksUser = Effect.gen(function* () {
  const request = yield* Effect.serviceOption(
    HttpServerRequest.HttpServerRequest,
  );
  const headers = Option.getOrUndefined(request)?.headers;
  const token = headers?.["x-forwarded-access-token"]?.trim();
  const id = headers?.["x-forwarded-user"]?.trim();
  if (!id || !token)
    return yield* permissionDenied(
      "This operation requires Databricks user authorization. Sign in and grant the app access.",
    );
  return {
    id,
    email: headers?.["x-forwarded-email"]?.trim() || undefined,
    token: Redacted.make(token),
  };
});
