import { Option, Result, Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Day, Zip } from "@effective-analytics/taxi-contracts/schema";
import { filterError } from "../../domain/filters";
import { dateBounds, type Metadata } from "./dates";
import type { Model } from "./model";

export interface FilterErrors {
  readonly summary: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly zip?: string | undefined;
}

const isDay = Schema.is(Day);
const isZip = Schema.is(Zip);

export function validateDraft(
  draft: Model["filterDraft"],
  metadata: Metadata,
): Result.Result<Filters, FilterErrors> {
  const input = Object.fromEntries(
    Object.entries(draft).filter(([, value]) => value !== ""),
  );
  const filters = Schema.decodeUnknownOption(Filters)(input);
  const bounds = dateBounds(metadata);
  const interval =
    bounds._tag === "Bounded"
      ? `between ${bounds.minDate} and ${bounds.maxDate}.`
      : undefined;
  const reversed =
    isDay(draft.from) && isDay(draft.to) && draft.from > draft.to;
  const dayError = (day: string, label: "start" | "end") => {
    if (!day) return undefined;
    if (!isDay(day)) return `Enter a valid ${label} date as YYYY-MM-DD.`;
    if (reversed) return "The start date must be on or before the end date.";
    if (
      bounds._tag === "Bounded" &&
      (day < bounds.minDate || day > bounds.maxDate)
    ) {
      return `Choose ${label === "start" ? "a start" : "an end"} date ${interval}`;
    }
    return undefined;
  };
  const from = dayError(draft.from, "start");
  const to = dayError(draft.to, "end");
  if (Option.isNone(filters) || from || to) {
    return Result.fail({
      summary: Option.isNone(filters)
        ? filterError
        : `Choose pickup dates ${interval}`,
      from,
      to,
      zip:
        draft.zip && !isZip(draft.zip)
          ? "Enter a five-digit ZIP code."
          : undefined,
    });
  }
  return Result.succeed(filters.value);
}
