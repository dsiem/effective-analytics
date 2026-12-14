import { Data } from "effect";
import { JobRunNotFound } from "@effective-analytics/databricks-jobs";
import {
  InvalidRequest,
  PermissionDenied,
  ServiceUnavailable,
  OperationTimeout,
  UpstreamError,
  permissionDenied,
  unavailable,
} from "@effective-analytics/databricks-workspace";
import {
  SavedFilterConflict,
  SavedFilterNotFound,
} from "@effective-analytics/workbench-core/errors";
import type {
  TimeoutService,
  UnavailableService,
  UpstreamService,
} from "@effective-analytics/taxi-contracts/api";

export {
  InvalidRequest,
  PermissionDenied,
  ServiceUnavailable,
  OperationTimeout,
  UpstreamError,
  permissionDenied,
  unavailable,
  SavedFilterConflict,
  SavedFilterNotFound,
  JobRunNotFound,
};
export type { WorkspaceRequestError } from "@effective-analytics/databricks-workspace";

export class JobReportPending extends Data.TaggedError("JobReportPending")<{
  readonly message: string;
}> {}

export class TripNotFound extends Data.TaggedError("TripNotFound")<{
  readonly message: string;
}> {}

export class GenieAgentModeUnavailable extends Data.TaggedError(
  "GenieAgentModeUnavailable",
)<{
  readonly message: string;
}> {}

export class GenieFailed extends Data.TaggedError("GenieFailed")<{
  readonly status: string;
  readonly message: string;
}> {}

export type ServiceError =
  | InvalidRequest
  | PermissionDenied
  | SavedFilterNotFound
  | TripNotFound
  | JobRunNotFound
  | JobReportPending
  | SavedFilterConflict
  | ServiceUnavailable<Exclude<UnavailableService, "analysis"> | "jobs">
  | UpstreamError<Exclude<UpstreamService, "analysis"> | "jobs">
  | OperationTimeout<TimeoutService>
  | GenieFailed
  | GenieAgentModeUnavailable;
