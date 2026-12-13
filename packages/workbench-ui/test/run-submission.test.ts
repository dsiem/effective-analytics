import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Fiber, Result } from "effect";
import * as RunSubmission from "../src/run-submission.js";

test("a rejected retry preserves the ID of an earlier uncertain submission", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const requestIds: string[] = [];
        const submit = yield* RunSubmission.make({
          submit: (_input: string, requestId) =>
            Effect.suspend(() => {
              requestIds.push(requestId);
              switch (requestIds.length) {
                case 1:
                  return Effect.fail("uncertain");
                case 2:
                  return Effect.fail("rejected");
                default:
                  return Effect.succeed(requestId);
              }
            }),
          idempotency: {
            key: (input) => input,
            retainIdOnFailure: (error) => error === "uncertain",
          },
        });

        assert.deepEqual(
          yield* Effect.result(submit("nightly")),
          Result.fail("uncertain"),
        );
        assert.deepEqual(
          yield* Effect.result(submit("nightly")),
          Result.fail("rejected"),
        );
        const recovered = yield* submit("nightly");
        assert.deepEqual(requestIds, [recovered, recovered, recovered]);
        assert.notEqual(yield* submit("nightly"), recovered);
      }),
    ),
  ));

test(
  "a submission settles after its caller leaves while other runs complete independently",
  {
    timeout: 5_000,
  },
  async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<string>();
        const accept = yield* Deferred.make<void>();
        const settled = yield* Deferred.make<void>();
        let settlements = 0;
        const submit = yield* RunSubmission.make({
          submit: (pipeline: string, requestId) =>
            pipeline === "nightly"
              ? Deferred.succeed(started, requestId).pipe(
                  Effect.andThen(Deferred.await(accept)),
                  Effect.as(requestId),
                )
              : Effect.succeed(requestId),
          idempotency: {
            key: (pipeline) => pipeline,
            retainIdOnFailure: () => true,
          },
          onSettled: Effect.suspend(() =>
            ++settlements === 2
              ? Deferred.succeed(settled, undefined)
              : Effect.void,
          ).pipe(Effect.asVoid),
        });

        const firstCaller = yield* Effect.forkChild(submit("nightly"));
        const firstId = yield* Deferred.await(started);
        yield* Fiber.interrupt(firstCaller);

        const second = yield* submit("incremental");
        assert.notEqual(second, firstId);
        assert.equal(settlements, 1);

        yield* Deferred.succeed(accept, undefined);
        yield* Deferred.await(settled);
      }).pipe(Effect.scoped),
    );
  },
);

test(
  "a keyed submission survives its caller and leaves different inputs free to settle",
  { timeout: 5_000 },
  async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<string>();
        const accept = yield* Deferred.make<void>();
        let rejectedId: string | undefined;
        const submit = yield* RunSubmission.make({
          submit: (pipeline: string, requestId) =>
            Effect.suspend(() => {
              if (pipeline === "nightly")
                return Deferred.succeed(started, requestId).pipe(
                  Effect.andThen(Deferred.await(accept)),
                  Effect.as(requestId),
                );
              if (!rejectedId) {
                rejectedId = requestId;
                return Effect.fail("rejected");
              }
              return Effect.succeed(requestId);
            }),
          idempotency: {
            key: (pipeline) => pipeline,
            retainIdOnFailure: () => false,
          },
        });

        const first = yield* Effect.forkChild(submit("nightly"));
        const firstId = yield* Deferred.await(started);
        yield* Fiber.interrupt(first);

        const rejectedAttempt = yield* Effect.result(submit("incremental"));
        assert.deepEqual(rejectedAttempt, Result.fail("rejected"));

        const retried = yield* submit("incremental");
        assert.notEqual(retried, rejectedId);
        assert.notEqual(retried, firstId);

        const returningCaller = yield* Effect.forkChild(submit("nightly"), {
          startImmediately: true,
        });
        yield* Deferred.succeed(accept, undefined);
        assert.equal(yield* Fiber.join(returningCaller), firstId);

        const next = yield* submit("nightly");
        assert.notEqual(next, firstId);
      }).pipe(Effect.scoped),
    );
  },
);
