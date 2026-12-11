import { Option, Result, Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { filterError } from "../../domain/filters";
import { dateBounds, type Metadata } from "./dates";
import type { Model } from "./model";

export function validateDraft(draft: Model["filterDraft"], metadata: Metadata) {
  const input = Object.fromEntries(
    Object.entries(draft).filter(([, value]) => value !== ""),
  );
  const filters = Schema.decodeUnknownOption(Filters)(input);
  if (Option.isNone(filters)) return Result.fail(filterError);
  const bounds = dateBounds(metadata);
  if (
    bounds._tag === "Bounded" &&
    [filters.value.from, filters.value.to].some(
      (day) => day && (day < bounds.minDate || day > bounds.maxDate),
    )
  ) {
    return Result.fail(
      `Choose pickup dates between ${bounds.minDate} and ${bounds.maxDate}.`,
    );
  }
  return Result.succeed(filters.value);
}
