import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";
import { Change, matches, ownsChange, reviewer, Ticket } from "./api.js";

const hostedTicket = Ticket.check(
  Schema.makeFilter((ticket) => ticket.audit !== undefined),
);
const queue = Schema.Struct({
  reviewers: Schema.Array(reviewer),
  tickets: Schema.Array(hostedTicket),
});
const forbidden = () => new HttpApiError.Forbidden({});
const failure = (error: DataApi.RpcError) =>
  error._tag === "PermissionDenied"
    ? forbidden()
    : new HttpApiError.ServiceUnavailable({});

export const connectReviews = Effect.fn(function* (endpoint: string) {
  const db = yield* DataApi.connect(endpoint);
  const listReviews = db.rpc("ea_review_queue", { output: queue });
  const saveReview = db.rpc("ea_review_save", {
    input: Schema.Struct({ change: Change }),
    output: Schema.NullOr(hostedTicket),
  });
  const list = listReviews().pipe(Effect.mapError(failure));
  const save = Effect.fn(function* (change: Change) {
    const ticket = yield* saveReview({ change }).pipe(Effect.mapError(failure));
    if (!ticket || !ownsChange(ticket, change)) return yield* forbidden();
    if (!matches(ticket, change)) return yield* new HttpApiError.Conflict({});
    return ticket;
  });
  return { list, save };
});
