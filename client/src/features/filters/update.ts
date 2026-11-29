import { Option, Result, Schema } from "effect";
import { Filters } from "@dsiem/taxi-contracts/filters";
import { filterError } from "../../domain/filters";
import type { Metadata } from "./dates";
import type { Model } from "./model";

export function validateDraft(draft: Model["filterDraft"], metadata: Metadata) {
  const input = Object.fromEntries(
    Object.entries(draft).filter(([, value]) => value !== ""),
  );
  const filters = Schema.decodeUnknownOption(Filters)(input);
  if (Option.isNone(filters)) return Result.fail(filterError);
  if (
    metadata &&
    [filters.value.from, filters.value.to].some(
      (day) => day && (day < metadata.from || day > metadata.to),
    )
  ) {
    return Result.fail(
      `Choose pickup dates between ${metadata.from} and ${metadata.to}.`,
    );
  }
  return Result.succeed(filters.value);
}
