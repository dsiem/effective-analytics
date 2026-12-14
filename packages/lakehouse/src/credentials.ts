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
const decodeCliToken = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ access_token: Schema.NonEmptyString })),
);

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
  return cliToken(auth.profile);
};

export const cliToken = (profile: string) => {
  return Effect.tryPromise((signal) =>
    run(
      "databricks",
      ["auth", "token", ...(profile ? ["--profile", profile] : [])],
      { signal, timeout: 15000, maxBuffer: 1024 * 1024 },
    ),
  ).pipe(
    Effect.flatMap(({ stdout }) => decodeCliToken(stdout)),
    Effect.map((value) => Redacted.make(value.access_token)),
    Effect.mapError(() =>
      unavailable(
        "auth",
        "Databricks CLI authentication failed. Run databricks auth login locally.",
      ),
    ),
    Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "30 seconds" : 0)),
  );
};
