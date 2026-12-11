import {
  dateRangeField,
  field,
  type DateRangeUpdate,
} from "@effective-analytics/ui-controls";
import type { H } from "../../ui/primitives";
import type { dateBounds } from "./dates";
import type { Model } from "./model";

/** Taxi sample controls. Other datasets replace this composition, not the panel. */
export function filterFields<Message>(
  h: H<Message>,
  options: {
    readonly draft: Model["filterDraft"];
    readonly bounds: ReturnType<typeof dateBounds>;
    readonly onZipChange: (zip: string) => Message;
    readonly onDateChange: (update: DateRangeUpdate) => Message;
  },
) {
  return [
    dateRangeField(h, {
      id: "pickup-dates",
      label: "Pickup dates",
      fromLabel: "Pickup start date",
      toLabel: "Pickup end date",
      value: options.draft,
      bounds: options.bounds,
      onInput: options.onDateChange,
    }),
    field(h, {
      id: "pickup-zip",
      label: "Pickup ZIP code",
      value: options.draft.zip,
      placeholder: "All pickup areas",
      onInput: options.onZipChange,
      control: (element) =>
        element
          .attr("inputmode", "numeric")
          .attr("pattern", "[0-9]{5}")
          .attr("maxlength", "5"),
    }),
  ];
}
