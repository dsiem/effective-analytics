import { Effect, Option, Result, Schema } from "effect";

import { AsyncResult } from "effect/reactivity";

export const AccessDenied = Schema.TaggedStruct("AccessDenied", {
  message: Schema.String,
});
export const Notice = Schema.Union([Schema.String, AccessDenied]);
export type Notice = typeof Notice.Type;

// Revocation is an observation that replaces the cached data. A transient
// failure can fall back to that observation, including a previous denial.
type Denial = typeof AccessDenied.Type;
export const accessObservation = <A, R>(read: Effect.Effect<A, Notice, R>) =>
  read.pipe(
    Effect.map(Result.succeed),
    Effect.catch((error) =>
      typeof error === "string"
        ? Effect.fail(error)
        : Effect.succeed(Result.fail(error)),
    ),
  );

export function observedRead<A>(
  read: AsyncResult.AsyncResult<Result.Result<A, Denial>, Notice>,
) {
  const last = AsyncResult.isSuccess(read)
    ? read
    : AsyncResult.isFailure(read)
      ? Option.getOrUndefined(read.previousSuccess)
      : undefined;
  const observation = last?.value;
  return {
    value: observation?._tag === "Success" ? observation.success : undefined,
    timestamp: last?.timestamp,
    error:
      Option.getOrUndefined(AsyncResult.error(read)) ??
      (observation?._tag === "Failure" ? observation.failure : undefined),
  };
}
