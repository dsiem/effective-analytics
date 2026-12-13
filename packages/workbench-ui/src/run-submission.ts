import { Cause, Effect, Exit, Fiber, Option, Semaphore } from "effect";

export interface Idempotency<Input, E> {
  readonly key: (input: Input) => string;
  readonly retainIdOnFailure: (error: E) => boolean;
}

type Attempt<A, E> =
  | {
      readonly _tag: "Pending";
      readonly fiber: Fiber.Fiber<A, E>;
    }
  | { readonly _tag: "Retry"; readonly requestId: string };

/**
 * Acquire in the scope that owns the submitted runs. A caller can stop waiting
 * while the owner continues the request and its settlement effect.
 *
 * An idempotency policy shares pending requests by input key and retains their
 * IDs for uncertain outcomes until a retry succeeds or the owner scope closes.
 */
export function make<Input, A, E, R, SettlementR = never>({
  submit,
  onSettled,
  idempotency,
}: {
  readonly submit: (input: Input, requestId: string) => Effect.Effect<A, E, R>;
  readonly onSettled?: Effect.Effect<void, never, SettlementR>;
  readonly idempotency: Idempotency<Input, E>;
}) {
  return Effect.gen(function* () {
    const owner = yield* Effect.scope;
    const attempts = new Map<string, Attempt<A, E>>();
    const lock = yield* Semaphore.make(1);
    return (input: Input) =>
      lock
        .withPermit(
          Effect.uninterruptible(
            Effect.gen(function* () {
              const key = idempotency.key(input);
              const previous = attempts.get(key);
              if (previous?._tag === "Pending") return previous.fiber;
              const requestId = previous?.requestId ?? crypto.randomUUID();
              const submission = Effect.scoped(submit(input, requestId)).pipe(
                Effect.result,
                Effect.tap(() => onSettled ?? Effect.void),
                Effect.flatMap(Effect.fromResult),
                Effect.onExit((exit) =>
                  lock.withPermit(
                    Effect.sync(() => {
                      const retain =
                        Exit.isFailure(exit) &&
                        (previous?._tag === "Retry" ||
                          Option.match(Cause.findErrorOption(exit.cause), {
                            onNone: () => true,
                            onSome: idempotency.retainIdOnFailure,
                          }));
                      if (retain) {
                        attempts.set(key, { _tag: "Retry", requestId });
                      } else {
                        attempts.delete(key);
                      }
                    }),
                  ),
                ),
              );
              const fiber = yield* Effect.forkIn(submission, owner);
              attempts.set(key, { _tag: "Pending", fiber });
              return fiber;
            }),
          ),
        )
        .pipe(Effect.flatMap(Fiber.join));
  });
}
