import { Data } from "effect";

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
