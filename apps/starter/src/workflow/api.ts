import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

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
  groupKey: Schema.NullOr(
    Schema.NonEmptyString.check(Schema.isMaxLength(1024)),
  ),
};
export const Change = Schema.Union([
  Schema.TaggedStruct("Submit", request),
  Schema.TaggedStruct("Decide", { id, status: decision }),
]);
export type Change = typeof Change.Type;
export const Ticket = Schema.Struct({
  ...request,
  audit: Schema.optionalKey(
    Schema.Struct({
      requester: Schema.NonEmptyString,
      submittedAt: Schema.String,
      decidedAt: Schema.NullOr(Schema.String),
      assignedToMe: Schema.Boolean,
    }),
  ),
  status: Schema.Union([Schema.Literal("Open"), decision]),
});
export type Ticket = typeof Ticket.Type;

export function ownsChange(ticket: Ticket, change: Change) {
  return (
    !ticket.audit || ticket.audit.assignedToMe === (change._tag === "Decide")
  );
}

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

export const ReviewQueue = Schema.Struct({
  tickets: Schema.Array(Ticket),
  reviewers: Schema.NullOr(Schema.Array(reviewer)),
});

const errors = [
  HttpApiError.Forbidden,
  HttpApiError.ServiceUnavailable,
] as const;
export const reviews = HttpApiGroup.make("reviews")
  .add(
    HttpApiEndpoint.get("list", "/reviews", {
      success: ReviewQueue,
      error: errors,
    }),
    HttpApiEndpoint.post("save", "/reviews", {
      payload: Change,
      success: Ticket,
      error: [...errors, HttpApiError.Conflict],
    }),
  )
  .prefix("/api");
