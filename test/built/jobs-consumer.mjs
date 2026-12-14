import assert from "node:assert/strict";
import { Effect, Schema } from "effect";
import { bindJob } from "@effective-analytics/databricks-jobs";
import { JobRunIdFromString } from "@effective-analytics/databricks-jobs/contracts";

const runs = bindJob(
  {
    request: (path) => {
      if (path.endsWith("/run-now")) return Effect.succeed({ run_id: 17 });
      if (path.includes("/runs/list"))
        return Effect.succeed({ runs: [{ job_id: 7, run_id: 0 }] });
      assert.match(path, /runs\/get\?run_id=17&/);
      return Effect.succeed({
        job_id: 7,
        run_id: 17,
        status: { state: "RUNNING" },
      });
    },
    statusOf: () => undefined,
  },
  { jobId: 7, parameters: Schema.Struct({}) },
);

const { id } = await Effect.runPromise(
  runs.submit({ input: {}, requestId: "test" }, "Ada"),
);
assert.equal(id, Schema.decodeUnknownSync(JobRunIdFromString)("17"));
assert.equal((await Effect.runPromise(runs.get(id))).state, "running");
const invalid = await Effect.runPromise(Effect.flip(runs.list));
assert.equal(invalid._tag, "UpstreamError");
assert.equal(invalid.service, "jobs");
