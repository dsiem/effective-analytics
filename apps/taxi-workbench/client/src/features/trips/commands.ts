import { Result, Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { clientRequests } from "../../lib/api-client";
import { result } from "../../lib/command-result";
import { Message as M } from "./messages";
export class LoadCommentCounts extends Command.Service<LoadCommentCounts>()(
  "LoadCommentCounts",
  {
    args: {
      tripIds: Schema.Array(TripSnapshot.fields.trip_id),
      version: Schema.Int,
    },
    success: M.cases.LoadedCommentCounts,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ tripIds, version }) =>
          result(
            request((client) =>
              client.tripComments.counts({ query: { tripIds } }),
            ),
          ).pipe(
            Effect.map((result) =>
              M.LoadedCommentCounts({
                version,
                result:
                  result._tag === "Success" &&
                  !tripIds.every((id) => Object.hasOwn(result.success, id))
                    ? Result.fail(
                        "Some comment counts were missing from the response.",
                      )
                    : result,
              }),
            ),
          ),
    ),
  );
}
