import { Option } from "effect";
import type { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import { CalendarRange } from "@effective-analytics/ui-controls";
import { calendarDay } from "../../lib/format";

export type Metadata = typeof DatasetMetadata.Type | null;

export function dateBounds(metadata: Metadata): typeof CalendarRange.Type {
  const minDate = Option.getOrNull(calendarDay(metadata?.from));
  const maxDate = Option.getOrNull(calendarDay(metadata?.to));
  return minDate && maxDate && minDate <= maxDate
    ? CalendarRange.Bounded({ minDate, maxDate })
    : CalendarRange.Unavailable();
}
