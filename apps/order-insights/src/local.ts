import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Effect } from "effect";
import { serve } from "./server.js";

const mode = process.argv.includes("--demo")
  ? "demo"
  : (process.env.ORDER_SOURCE ?? "demo");
if (mode === "databricks") {
  await import("./main.js");
} else if (mode === "demo") {
  const { demo } = await import("./demo.js");
  const program = Effect.gen(function* () {
    const run = yield* demo;
    return yield* serve({ engine: "DuckDB", table: "Synthetic orders" }, run);
  });
  NodeRuntime.runMain(Effect.scoped(program));
} else {
  throw new Error("ORDER_SOURCE must be demo or databricks");
}
