import { Data, Predicate } from "effect";
import {
  type PermissionDenied,
  type ServiceUnavailable,
  permissionDenied,
} from "@effective-analytics/service-contracts/errors";

export class UpstreamError<
  const S extends string = string,
> extends Data.TaggedError("UpstreamError")<{
  readonly service: S;
  readonly message: string;
  readonly upstreamStatus?: number;
  readonly upstreamCode?: "FEATURE_DISABLED";
  readonly cause?: unknown;
}> {}

export const isWorkspacePermissionDenied = (cause: unknown) =>
  Predicate.isTagged(cause, "UpstreamError") &&
  "upstreamStatus" in cause &&
  cause.upstreamStatus === 403;

export const mapWorkspacePermission =
  (message: string) =>
  <E>(error: E) =>
    isWorkspacePermissionDenied(error) ? permissionDenied(message) : error;

type TimeoutService = "workspace" | "warehouse" | "genie" | "genie_csv";

export class OperationTimeout<
  const S extends TimeoutService = TimeoutService,
> extends Data.TaggedError("OperationTimeout")<{
  readonly service: S;
  readonly message: string;
}> {}

export type WorkspaceRequestError =
  | PermissionDenied
  | ServiceUnavailable<"auth" | "workspace">
  | UpstreamError<"workspace">
  | OperationTimeout<"workspace">;
