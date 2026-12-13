import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect } from "effect";
import { scopedRead } from "@effective-analytics/query";

test("scoped reads prepare, execute and release under each caller's identity", async () => {
  class Viewer extends Context.Service<Viewer, string>()("test/Viewer") {}
  const released: string[] = [];
  const read = scopedRead(
    Effect.acquireRelease(
      Effect.gen(function* () {
        const owner = yield* Viewer;
        return {
          all: (input: { readonly denied: boolean }) =>
            Effect.gen(function* () {
              yield* Effect.yieldNow;
              const viewer = yield* Viewer;
              assert.equal(viewer, owner);
              assert.ok(!released.includes(owner));
              if (input.denied) return yield* Effect.fail("denied");
              return [owner];
            }),
        };
      }),
      () =>
        Effect.map(Viewer, (viewer) => {
          released.push(viewer);
        }),
    ),
  );
  const results = await Effect.runPromise(
    Effect.all(
      [
        read
          .all({ denied: false })
          .pipe(Effect.provideService(Viewer, "alice")),
        read
          .all({ denied: true })
          .pipe(Effect.flip, Effect.provideService(Viewer, "bob")),
      ],
      { concurrency: "unbounded" },
    ),
  );
  assert.deepEqual(results, [["alice"], "denied"]);
  assert.deepEqual(released.sort(), ["alice", "bob"]);
});
