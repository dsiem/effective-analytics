import { Effect, Layer } from "effect";
import { Lakebase } from "@effective-analytics/lakehouse/lakebase";
import { Settings } from "./settings.js";

export { Lakebase };
export const lakebaseLayer = Layer.unwrap(
  Effect.map(Settings, (settings) =>
    Lakebase.layer({
      host: settings.pgHost,
      port: settings.pgPort,
      database: settings.pgDatabase,
      username: settings.pgUser || settings.clientId,
      password: settings.pgPassword,
      endpoint: settings.lakebaseEndpoint,
      applicationName: "databricks-effect-app",
      deniedMessage:
        "You need permission to access saved filters and comments.",
    }),
  ),
);
