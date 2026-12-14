import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError } from "effect/http-api";

const id = Schema.String.check(Schema.isUUID(4));
export const subject = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(120),
);
export const reviewer = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(60),
);
export const decision = Schema.Literals(["Approved", "Returned"]);
const request = {
  id,
  subject,
  reviewer,
  groupKey: Schema.NullOr(Schema.NonEmptyString),
};
export const Change = Schema.Union([
  Schema.TaggedStruct("Submit", request),
  Schema.TaggedStruct("Decide", { id, status: decision }),
]);
export type Change = typeof Change.Type;
export const Ticket = Schema.Struct({
  ...request,
  status: Schema.Union([Schema.Literal("Open"), decision]),
});
export type Ticket = typeof Ticket.Type;

export function matches(ticket: Ticket, change: Change) {
  return (
    ticket.id === change.id &&
    (change._tag === "Submit"
      ? ticket.subject === change.subject &&
        ticket.reviewer === change.reviewer &&
        ticket.groupKey === change.groupKey
      : ticket.status === change.status)
  );
}

const errors = [
  HttpApiError.Forbidden,
  HttpApiError.ServiceUnavailable,
] as const;
export const reviews = HttpApiEndpoint.get("reviews", "/reviews", {
  success: Schema.Array(Ticket),
  error: errors,
});
export const write = HttpApiEndpoint.post("write", "/reviews", {
  payload: Change,
  success: Ticket,
  error: [...errors, HttpApiError.Conflict],
});
