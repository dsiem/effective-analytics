import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Effect } from "effect";
import { live, sourceName } from "./live.js";
import { serve } from "./server.js";

const program = Effect.gen(function* () {
  const run = yield* live;
  return yield* serve({ engine: "Databricks SQL", table: sourceName }, run);
});

NodeRuntime.runMain(Effect.scoped(program));
