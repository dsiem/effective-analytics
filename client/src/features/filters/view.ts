import { Option } from "effect";
import { CalendarRange, dateField } from "../../ui/date-field";
import { field } from "@dsiem/workbench-ui/filters";
import type { H } from "../../ui/primitives";
import type { dateBounds } from "./dates";
import type { Model } from "./model";

/** Taxi sample controls. Other datasets replace this composition, not the panel. */
export function filterFields<Message>(
  h: H<Message>,
  options: {
    readonly draft: Model["filterDraft"];
    readonly datePickers: ReturnType<typeof dateBounds>;
    readonly onChange: (
      field: keyof Model["filterDraft"],
      value: string,
    ) => Message;
  },
) {
  return [
    ...(
      [
        ["from", "Pickup start date"],
        ["to", "Pickup end date"],
      ] as const
    ).map(([key, label]) =>
      dateField(h, {
        calendarLabel: key === "from" ? "Choose start date" : "Choose end date",
        id: `pickup-${key}`,
        preferEnd: key === "to",
        label,
        value: options.draft[key],
        bounds: Option.match(options.datePickers, {
          onNone: CalendarRange.Unavailable,
          onSome: (pickers) => CalendarRange.Bounded(pickers[key]),
        }),
        onInput: (value) => options.onChange(key, value),
      }),
    ),
    field(h, {
      id: "pickup-zip",
      label: "Pickup ZIP code",
      value: options.draft.zip,
      placeholder: "All pickup areas",
      onInput: (value) => options.onChange("zip", value),
      control: (element) =>
        element
          .attr("inputmode", "numeric")
          .attr("pattern", "[0-9]{5}")
          .attr("maxlength", "5"),
    }),
  ];
}
