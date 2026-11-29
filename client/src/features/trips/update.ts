import { Match, Option, Result } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiStruct } from "@effect/ui";
import type { Filters } from "@dsiem/taxi-contracts/filters";
import { tripCommentCountLimit } from "@dsiem/taxi-contracts/trip-comments";

import type { WorkflowCommand } from "@dsiem/workbench-ui/workflow-command";
import type { Transition } from "@dsiem/workbench-ui/transition";
import { inspection, records } from "./records";
import * as TripsCommands from "./commands";
import { Message as M, type Message } from "./messages";
import {
  emptyCommentCounts,
  type Model,
  type Sort,
  previewRows,
} from "./model";

type Change = Transition<
  Model,
  Message,
  TripsCommands.LoadCommentCounts | WorkflowCommand<"PostComment">
>;

function countComments(model: Model, retry = false): Change {
  const counts = model.commentCounts;
  if (counts.data.waiting || (AsyncResult.isFailure(counts.data) && !retry))
    return { model };
  const loaded = Option.getOrUndefined(AsyncResult.value(counts.data));
  const rows = previewRows(model.preview);
  if (Option.isNone(model.visible)) return { model };
  const { first, last } = model.visible.value;
  const tripIds = rows
    .slice(first, last + 1)
    .map(({ trip_id }) => trip_id)
    .filter((id) => retry || !loaded || !Object.hasOwn(loaded, id))
    .slice(0, tripCommentCountLimit);
  if (!tripIds.length) return { model };
  const version = counts.version + 1;
  return {
    model: {
      ...model,
      commentCounts: { version, data: AsyncResult.waiting(counts.data) },
    },
    commands: [TripsCommands.LoadCommentCounts.make({ tripIds, version })],
  };
}

function invalidateCommentCounts(
  counts: Model["commentCounts"],
): Model["commentCounts"] {
  const error = AsyncResult.error(counts.data);
  return {
    version: counts.version,
    data: Option.match(error, {
      onNone: AsyncResult.initial,
      onSome: AsyncResult.fail,
    }),
  };
}

export function updateTrips(
  model: Model,
  message: Exclude<
    Message,
    {
      _tag:
        | "ReloadRecords"
        | "SortTrips"
        | "MoreComments"
        | "RetryComments"
        | "RetryDetail";
    }
  >,
): Change {
  function inspect(
    message: ReturnType<typeof M.InspectTrip | typeof M.InspectComments>,
  ): Change {
    const changed = inspection.update(
      model,
      inspection.Message.Inspect({ row: message.trip }),
    );
    return {
      model: {
        ...changed.model,
        inspectorFocus: message._tag === "InspectTrip" ? "details" : "comments",
      },
    };
  }
  const updateInspection = (
    message: typeof inspection.Message.Type,
  ): Change => {
    const changed = inspection.update(model, message);
    if (changed.outMessage)
      return countComments({
        ...changed.model,
        commentCounts: invalidateCommentCounts(changed.model.commentCounts),
      });
    return {
      model: changed.model,
      ...(changed.commands ? { commands: changed.commands } : {}),
    };
  };
  return Match.value(message).pipe(
    Match.tags({
      RecordBatch: (message) => {
        const next = records.update(model, message);
        return next === model ? { model } : countComments(next);
      },
      RecordsFinished: (message) => ({ model: records.update(model, message) }),

      LoadedCommentCounts: (message) => {
        const counts = model.commentCounts;
        if (!counts.data.waiting || message.version !== counts.version)
          return { model };
        const data = Result.match(message.result, {
          onFailure: (error) =>
            typeof error === "string"
              ? AsyncResult.failWithPrevious(error, {
                  previous: Option.some(counts.data),
                })
              : AsyncResult.fail(error),
          onSuccess: (received) =>
            AsyncResult.success({
              ...Option.getOrUndefined(AsyncResult.value(counts.data)),
              ...received,
            }),
        });
        return countComments({
          ...model,
          commentCounts: { version: counts.version, data },
        });
      },
      RetryCommentCounts: () => {
        return AsyncResult.isFailure(model.commentCounts.data)
          ? countComments(model, true)
          : { model };
      },
      TripsScrolled: (message) => {
        const { generation, visible } = message;
        if (
          generation !== model.loadGeneration ||
          model.preview._tag === "Idle"
        )
          return { model };
        return countComments(
          UiStruct.evolve(model, { visible: () => Option.some(visible) }),
        );
      },
      InspectTrip: inspect,
      InspectComments: inspect,
    }),
    Match.orElse(updateInspection),
  );
}

export function reloadTrips(
  model: Model,
  { filters, sort }: { filters: Filters; sort: typeof Sort.Type },
): Change {
  return records.load<Model>(
    {
      ...model,
      visible: Option.none(),
      selectedRow: Option.none(),
      commentCounts: emptyCommentCounts(model.commentCounts.version),
    },
    { filters, sort },
  );
}
