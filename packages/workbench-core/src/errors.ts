import { Data } from "effect";

export {
  InvalidRequest,
  PermissionDenied,
  ServiceUnavailable,
  permissionDenied,
  unavailable,
} from "@effective-analytics/service-contracts/errors";
export {
  JobRunNotFound,
  JobReportPending,
} from "@effective-analytics/service-contracts/jobs";

export class SavedFilterNotFound extends Data.TaggedError(
  "SavedFilterNotFound",
)<{
  readonly id: string;
  readonly message: string;
}> {}

export class SavedFilterConflict extends Data.TaggedError(
  "SavedFilterConflict",
)<{
  readonly id: string;
  readonly message: string;
}> {}
