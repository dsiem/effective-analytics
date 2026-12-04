import { Schema } from "effect";

export const statuses = ["Open", "In progress", "Waiting", "Closed"] as const;
export const priorities = ["Urgent", "High", "Medium", "Low"] as const;
const label = (max: number) =>
  Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(max));
const fields = {
  title: label(160),
  description: Schema.String.check(Schema.isMaxLength(8000)),
  category: label(48),
  status: Schema.Literals(statuses),
  priority: Schema.Literals(priorities),
};
const positive = Schema.Int.check(Schema.isGreaterThan(0));
export const Draft = Schema.Struct(fields);
export type Draft = typeof Draft.Type;
export const Revision = Schema.Struct({
  ...fields,
  id: positive,
  version: positive,
});
export const Ticket = Schema.Struct({
  ...Revision.fields,
  updated: Schema.Int,
});
export type Ticket = typeof Ticket.Type;
export const Queue = Schema.Struct({
  local: Schema.Boolean,
  standalone: Schema.Boolean,
  tickets: Schema.Array(Ticket),
});
