import { Data } from "effect";
import type {
  PermissionDenied,
  ServiceUnavailable,
  UpstreamError,
} from "@effective-analytics/workbench-core/errors";
export {
  permissionDenied,
  unavailable,
  UpstreamError,
  type ServiceUnavailable,
} from "@effective-analytics/workbench-core/errors";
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
