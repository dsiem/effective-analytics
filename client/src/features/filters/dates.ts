import { Option } from "effect";

import type { DatasetMetadata } from "@dsiem/taxi-contracts/dataset";
import { calendarDay } from "../../lib/format";
import type { Model } from "./model";

export type Metadata = typeof DatasetMetadata.Type | null;

export function dateBounds(model: Model, metadata: Metadata) {
  if (!metadata || metadata.from > metadata.to) return Option.none();
  const clamp = (day: string) =>
    day < metadata.from ? metadata.from : day > metadata.to ? metadata.to : day;
  const from = calendarDay(model.filterDraft.from);
  const to = calendarDay(model.filterDraft.to);
  return Option.some({
    from: {
      minDate: metadata.from,
      maxDate: Option.match(to, { onSome: clamp, onNone: () => metadata.to }),
    },
    to: {
      minDate: Option.match(from, {
        onSome: clamp,
        onNone: () => metadata.from,
      }),
      maxDate: metadata.to,
    },
  });
}
