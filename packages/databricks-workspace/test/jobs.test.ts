import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { JobRunId } from "@effective-analytics/workbench-core/contracts";
import { bindJob } from "../src/jobs.js";

test("job requests are lazy, repeatable, and gated by configuration", async () => {
  const paths: string[] = [];
  const bind = (jobId: number | null) =>
    bindJob(
      {
        statusOf: () => undefined,
        request: (path) => {
          paths.push(path);
          return Effect.succeed({ runs: [] });
        },
      },
      {
        jobId,
        parameters: Schema.Struct({}),
        readReport: () => Effect.succeedNone,
      },
    );
  const disabled = bind(null);
  const enabled = bind(42);
  const lookup = disabled.get(JobRunId.make(1));
  assert.deepEqual(paths, []);
  assert.equal(
    (await Effect.runPromise(Effect.flip(disabled.list)))._tag,
    "ServiceUnavailable",
  );
  assert.equal(
    (await Effect.runPromise(Effect.flip(lookup)))._tag,
    "ServiceUnavailable",
  );
  assert.deepEqual(paths, []);
  await Effect.runPromise(enabled.list);
  await Effect.runPromise(enabled.list);
  assert.deepEqual(
    paths,
    Array(2).fill("/api/2.2/jobs/runs/list?job_id=42&limit=10"),
  );
});
