import { NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { LakebaseSql, lakebaseSqlLayer } from "./lakebase.js";
import { initializeAppSchema } from "./lakebase-schema.js";
import { Settings } from "../server/src/settings.js";
import { workspaceLayer } from "../server/src/workspace.js";

NodeRuntime.runMain(
  LakebaseSql.use((database) => database.use(initializeAppSchema)).pipe(
    Effect.andThen(Effect.log("Lakebase application schema is ready")),
    Effect.provide(
      lakebaseSqlLayer.pipe(
        Layer.provide(workspaceLayer),
        Layer.provide(Settings.layer),
      ),
    ),
  ),
);
