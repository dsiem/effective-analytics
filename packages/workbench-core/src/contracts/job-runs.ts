import { Schema } from "effect";
import {
  JobRunId,
  JobRunSummary,
} from "@effective-analytics/service-contracts/jobs";
import { UUIDv4 } from "./fields.js";

export {
  JobRunId,
  JobRunState,
  JobRunSummary,
} from "@effective-analytics/service-contracts/jobs";

export const JobRunIdFromString = Schema.String.check(
  Schema.isPattern(/^[1-9]\d*$/),
).pipe(Schema.decodeTo(Schema.FiniteFromString), Schema.decodeTo(JobRunId));

export const JobRunReference = Schema.Struct({ id: JobRunId });

export const jobSubmission = <Input extends Schema.Top>(input: Input) =>
  Schema.Struct({ input, requestId: UUIDv4 });

export const jobRunDetails = <Input extends Schema.Top>(input: Input) =>
  Schema.Struct({
    ...JobRunSummary.fields,
    input: Schema.NullOr(input),
    reason: Schema.NullOr(Schema.String),
    reasonCode: Schema.optionalKey(Schema.Literal("permission_denied")),
  });

export const localRunSchema = <Input extends Schema.Top>(input: Input) =>
  Schema.Struct({ id: JobRunId, input, completedAt: Schema.String });
