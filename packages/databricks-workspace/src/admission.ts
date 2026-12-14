import { type Duration, Effect, Exit, Scope, Semaphore } from "effect";

// Construct once per service. The deadline includes waiting for a permit.
export const makeAdmission = <Timeout>({
  concurrency,
  timeout,
  onTimeout,
}: {
  readonly concurrency: number;
  readonly timeout: Duration.Input;
  readonly onTimeout: () => Timeout;
}) => {
  const semaphore = Semaphore.makeUnsafe(concurrency);
  const withinDeadline = Effect.timeoutOrElse({
    duration: timeout,
    orElse: () => Effect.fail(onTimeout()),
  });
  return {
    effect: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      semaphore.withPermit(effect).pipe(withinDeadline),
    scoped: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(yield* Scope.Scope);
        return yield* semaphore.takeScoped(1).pipe(
          Effect.andThen(effect),
          Scope.provide(scope),
          withinDeadline,
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
        );
      }),
  };
};
