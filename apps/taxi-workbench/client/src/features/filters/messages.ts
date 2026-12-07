import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const Message = UiSchema.TaggedEnum({
  ZipChanged: { zip: Schema.String },
  DatesChanged: {
    update: Schema.Struct({
      from: Schema.optionalKey(Schema.String),
      to: Schema.optionalKey(Schema.String),
    }),
  },
  ApplyFilters: {},
  ResetFilters: {},
});
export type Message = typeof Message.Type;
