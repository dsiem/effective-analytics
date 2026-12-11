import { Layer, Result, Schema } from "effect";
import { Command, UiHttpApi } from "effect/ui";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { TripCommentCountSearch } from "@effective-analytics/taxi-contracts/trip-comments";
import { ApiClient, withUiRequestDeadline } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Message as M } from "./messages";

export class LoadCommentCounts extends UiHttpApi.CommandService<LoadCommentCounts>()(
  "LoadCommentCounts",
  {
    api: AppApi,
    client: ApiClient,
    group: "tripComments",
    endpoint: "counts",
    args: {
      tripIds: Schema.toType(TripCommentCountSearch.fields.tripIds),
      version: Schema.Int,
    },
    request: ({ tripIds }) => ({ query: { tripIds } }),
  },
) {
  static override readonly layer = this.toLayer(
    withUiRequestDeadline(this),
  ).pipe(Layer.provide(super.layer));
}

export function loadCommentCounts(
  tripIds: TripCommentCountSearch["tripIds"],
  version: number,
) {
  return LoadCommentCounts.make({ tripIds, version }).pipe(
    Command.match({
      onSuccess: (counts) =>
        M.LoadedCommentCounts({
          version,
          result: tripIds.every((id) => Object.hasOwn(counts, id))
            ? Result.succeed(counts)
            : Result.fail(
                "Some comment counts were missing from the response.",
              ),
        }),
      onFailure: (cause) =>
        M.LoadedCommentCounts({ version, result: Result.fail(failure(cause)) }),
    }),
  );
}
