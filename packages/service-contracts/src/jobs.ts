import { Data, Schema } from "effect";

export const JobRunId = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
).pipe(Schema.brand("JobRunId"));
export type JobRunId = typeof JobRunId.Type;

export const JobRunState = Schema.Literals([
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
  "unknown",
]);
export type JobRunState = typeof JobRunState.Type;

export const JobRunSummary = Schema.Struct({
  id: JobRunId,
  state: JobRunState,
  startedAt: Schema.NullOr(Schema.Int),
  endedAt: Schema.NullOr(Schema.Int),
  requestedBy: Schema.NullOr(Schema.NonEmptyString),
});
export type JobRunSummary = typeof JobRunSummary.Type;

export class JobRunNotFound extends Data.TaggedError("JobRunNotFound")<{
  readonly message: string;
}> {}

export class JobReportPending extends Data.TaggedError("JobReportPending")<{
  readonly message: string;
}> {}
