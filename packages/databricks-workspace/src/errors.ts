import { Data, Predicate } from "effect";

export class InvalidRequest extends Data.TaggedError("InvalidRequest")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PermissionDenied extends Data.TaggedError("PermissionDenied")<{
  readonly message: string;
}> {}

export class ServiceUnavailable<
  const S extends string = string,
> extends Data.TaggedError("ServiceUnavailable")<{
  readonly service: S;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const unavailable = <const S extends string>(
  service: S,
  message: string,
  cause?: unknown,
) => new ServiceUnavailable({ service, message, cause });

export const permissionDenied = (message: string) =>
  new PermissionDenied({ message });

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
