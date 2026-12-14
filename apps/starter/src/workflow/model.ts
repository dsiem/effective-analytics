import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema, Validation } from "effect/ui";
import {
  Change,
  decision,
  matches,
  ownsChange,
  type ReviewQueue,
  reviewer,
  subject,
  Ticket,
} from "./api.js";

export const Draft = Validation.make({
  subject: {
    required: "Describe the request.",
    rules: [
      Validation.Rule.fromSchema(
        subject,
        "Use 1–120 characters without leading or trailing spaces.",
      ),
    ],
  },
  reviewer: {
    required: "Name a reviewer.",
    rules: [
      Validation.Rule.fromSchema(
        reviewer,
        "Use 1–60 characters without leading or trailing spaces.",
      ),
    ],
  },
});
export const empty = Draft.init({ subject: "", reviewer: "" });
export const SaveState = UiSchema.TaggedEnum({
  Ready: {},
  Saving: {},
  Saved: { ticket: Ticket },
  Unconfirmed: { change: Change },
  Conflict: {},
  Denied: {},
});
export const Message = UiSchema.TaggedEnum({
  Edit: {
    name: Schema.Literals(["subject", "reviewer"]),
    value: Schema.String,
  },
  Submit: { id: Schema.String },
  Decide: { id: Schema.String, status: decision },
  Finished: { change: Change, result: SaveState },
  QueueChanged: {},
  Retry: {},
  Refresh: {},
});

// A lost response can still invalidate the queue. Match the exact intent before offering a retry.
export function reconcile(
  draft: typeof Draft.State.Type,
  state: typeof SaveState.Type,
  queue: AsyncResult.AsyncResult<typeof ReviewQueue.Type, unknown>,
) {
  if (state._tag !== "Unconfirmed" || !AsyncResult.isSuccess(queue))
    return { draft, state };
  const { change } = state;
  const ticket = queue.value.tickets.find((row) => row.id === change.id);
  if (!ticket || (change._tag === "Decide" && ticket.status === "Open"))
    return { draft, state };
  if (!ownsChange(ticket, change) || !matches(ticket, change))
    return { draft, state: SaveState.Conflict() };
  return {
    draft: change._tag === "Submit" ? empty : draft,
    state: SaveState.Saved({ ticket }),
  };
}

export const busy = (state: typeof SaveState.Type) =>
  state._tag === "Saving" || state._tag === "Unconfirmed";
