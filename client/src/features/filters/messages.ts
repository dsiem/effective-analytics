import { Schema } from "effect";
import { UiSchema } from "@effect/ui";

export const Message = UiSchema.TaggedEnum({
  FilterChanged: {
    field: Schema.Literals(["from", "to", "zip"]),
    value: Schema.String,
  },
  ApplyFilters: {},
  ResetFilters: {},
});
export type Message = typeof Message.Type;
