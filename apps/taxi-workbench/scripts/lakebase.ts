import { Config, Effect, Layer, Redacted } from "effect";
import { Lakebase } from "@effective-analytics/databricks-lakebase/postgres";
import { Settings } from "../server/src/settings.js";

const text = (name: string, fallback = "") =>
  Config.String(name).pipe(Config.withDefault(fallback));
export const setupConfig = Config.all({
  pgHost: text("PGHOST"),
  pgPort: Config.Port("PGPORT").pipe(Config.withDefault(5432)),
  pgDatabase: text("PGDATABASE", "databricks_postgres"),
  pgUser: text("PGUSER"),
  pgPassword: Config.Redacted("PGPASSWORD").pipe(
    Config.withDefault(Redacted.make("")),
  ),
  lakebaseEndpoint: text("LAKEBASE_ENDPOINT"),
});

export { Lakebase };
export const lakebaseLayer = Layer.unwrap(
  Effect.map(Effect.all([Settings, setupConfig]), ([{ clientId }, settings]) =>
    Lakebase.layer({
      host: settings.pgHost,
      port: settings.pgPort,
      database: settings.pgDatabase,
      username: settings.pgUser || clientId,
      password: settings.pgPassword,
      endpoint: settings.lakebaseEndpoint,
      applicationName: "databricks-effect-app",
      deniedMessage:
        "You need permission to access saved filters and comments.",
    }),
  ),
);
