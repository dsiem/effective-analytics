import { NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { Lakebase, lakebaseLayer } from "../server/src/lakebase.js";
import { initializeAppSchema } from "../server/src/lakebase-schema.js";
import { Settings } from "../server/src/settings.js";
import { workspaceLayer } from "../server/src/workspace.js";

NodeRuntime.runMain(
  Lakebase.use((database) =>
    database.use((sql) =>
      initializeAppSchema(sql, process.env.APP_SERVICE_PRINCIPAL_ID),
    ),
  ).pipe(
    Effect.andThen(Effect.log("Lakebase application schema is ready")),
    Effect.provide(
      lakebaseLayer.pipe(
        Layer.provide(workspaceLayer),
        Layer.provide(Settings.layer),
      ),
    ),
  ),
);
