import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { Lakebase } from "@effective-analytics/databricks-lakebase";
import { Change, matches, ownsChange, reviewer, Ticket } from "./api.js";

const hostedTicket = Ticket.check(
  Schema.makeFilter((ticket) => ticket.audit !== undefined),
);
const queue = Schema.Struct({
  reviewers: Schema.Array(reviewer),
  tickets: Schema.Array(hostedTicket),
});
const forbidden = () => new HttpApiError.Forbidden({});
const failure = (error: Lakebase.MethodError) =>
  error._tag === "PermissionDenied"
    ? forbidden()
    : new HttpApiError.ServiceUnavailable({});

const reviews = Effect.gen(function* () {
  const readQueue = yield* Lakebase.method("ea_review_queue", {
    output: queue,
  });
  const saveReview = yield* Lakebase.method("ea_review_save", {
    parameter: "change",
    input: Change,
    output: Schema.NullOr(hostedTicket),
  });
  const list = readQueue().pipe(Effect.mapError(failure));
  const save = Effect.fn(function* (change: Change) {
    const ticket = yield* saveReview(change).pipe(Effect.mapError(failure));
    if (!ticket || !ownsChange(ticket, change)) return yield* forbidden();
    if (!matches(ticket, change)) return yield* new HttpApiError.Conflict({});
    return ticket;
  });
  return { list, save };
});

export const connectReviews = (endpoint: string) =>
  reviews.pipe(Effect.provide(Lakebase.layer(endpoint)));
