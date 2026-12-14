import type { OperationTimeout } from "@effective-analytics/databricks-workspace";
export {
  OperationTimeout,
  type WorkspaceRequestError,
} from "@effective-analytics/databricks-workspace";
import { Data } from "effect";
import type {
  UnavailableService,
  UpstreamService,
} from "@effective-analytics/taxi-contracts/api";
import {
  InvalidRequest,
  PermissionDenied,
  SavedFilterNotFound,
  JobRunNotFound,
  JobReportPending,
  SavedFilterConflict,
  UpstreamError,
  ServiceUnavailable,
} from "@effective-analytics/workbench-core/errors";
export {
  InvalidRequest,
  PermissionDenied,
  SavedFilterNotFound,
  JobRunNotFound,
  JobReportPending,
  SavedFilterConflict,
  UpstreamError,
  ServiceUnavailable,
  isWorkspacePermissionDenied,
  mapWorkspacePermission,
  permissionDenied,
  unavailable,
} from "@effective-analytics/workbench-core/errors";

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
  | OperationTimeout
  | GenieFailed
  | GenieAgentModeUnavailable;
