import { Data } from "effect";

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
