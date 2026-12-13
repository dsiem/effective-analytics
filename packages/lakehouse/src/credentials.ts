import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Effect, Exit, Redacted, Schema } from "effect";
import type { SqlError } from "effect/sql/SqlError";
import { Credentials } from "@effective-analytics/databricks-sql";
import {
  type PermissionDenied,
  type ServiceUnavailable,
  unavailable,
} from "@effective-analytics/workbench-core/errors";

export type AccessToken = Effect.Effect<
  Redacted.Redacted<string>,
  ServiceUnavailable<"auth"> | PermissionDenied | SqlError
>;

export type AppCredentials =
  | { readonly token: Redacted.Redacted<string> }
  | {
      readonly clientId: string;
      readonly clientSecret: Redacted.Redacted<string>;
      readonly scope?: string;
    }
  | { readonly profile: string };

const run = promisify(execFile);
const CliToken = Schema.Struct({ access_token: Schema.NonEmptyString });

export const appToken = (
  host: string,
  auth: AppCredentials,
): Effect.Effect<AccessToken> => {
  const authError = () =>
    unavailable(
      "auth",
      "Databricks authentication failed. Run databricks auth login locally, or check the app service principal.",
    );
  if ("token" in auth)
    return Effect.succeed(
      Redacted.value(auth.token).trim()
        ? Effect.succeed(auth.token)
        : Effect.fail(authError()),
    );
  if ("clientId" in auth)
    return Effect.succeed(
      Credentials.clientCredentials({
        host,
        clientId: auth.clientId,
        clientSecret: auth.clientSecret,
        scope: auth.scope ?? "sql",
      }),
    );
  return Effect.tryPromise({
    try: async (signal) =>
      JSON.parse(
        (
          await run(
            "databricks",
            [
              "auth",
              "token",
              ...(auth.profile ? ["--profile", auth.profile] : []),
            ],
            { signal, timeout: 15000, maxBuffer: 1024 * 1024 },
          )
        ).stdout,
      ) as unknown,
    catch: authError,
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(CliToken)),
    Effect.map((value) => Redacted.make(value.access_token)),
    Effect.mapError(authError),
    Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "30 seconds" : 0)),
  );
};
