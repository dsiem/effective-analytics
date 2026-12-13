import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Deferred, Effect, Fiber } from "effect";
import { Read } from "@effective-analytics/query";

test("scoped reads prepare, execute and release under each caller's identity", async () => {
  class Viewer extends Context.Service<Viewer, string>()("test/Viewer") {}
  const released: string[] = [];
  const read = Read.scoped(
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

test("interrupting a scoped read releases its acquisition before the caller resumes", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let released = 0;
      const read = Read.scoped(
        Effect.acquireRelease(
          Effect.succeed({
            all: () =>
              Effect.andThen(
                Deferred.succeed(started, undefined),
                Effect.never,
              ),
          }),
          () =>
            Effect.sync(() => {
              released++;
            }),
        ),
      );
      const running = yield* Effect.forkChild(read.all({}));
      yield* Deferred.await(started);
      yield* Fiber.interrupt(running);
      assert.equal(released, 1);
    }).pipe(Effect.timeout("5 seconds")),
  );
});
