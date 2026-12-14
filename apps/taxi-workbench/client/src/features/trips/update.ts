import { resetTableResult } from "@effective-analytics/table";
import { Equal, Option, Result } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiStruct } from "effect/ui";
import { tripCommentCountLimit } from "@effective-analytics/taxi-contracts/trip-comments";

import type { Transition } from "@effective-analytics/workbench-ui/transition";
import { records, type TripQuery } from "./records";
import * as TripsCommands from "./commands";
import type { GridAction, Message } from "./messages";
import { emptyCommentCounts, type Model, visibleRows } from "./model";

type Change = Transition<Model, Message, TripsCommands.LoadCommentCounts>;

function countComments(model: Model, retry = false): Change {
  const counts = model.commentCounts;
  if (counts.data.waiting || (AsyncResult.isFailure(counts.data) && !retry))
    return { model };
  const loaded = Option.getOrUndefined(AsyncResult.value(counts.data));
  const rows = visibleRows(model);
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
    commands: [TripsCommands.loadCommentCounts(tripIds, version)],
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

export function updateTrips(model: Model, message: GridAction): Change {
  switch (message._tag) {
    case "ChangeTools":
      return { model: { ...model, tools: message.tools } };
    case "EditTable":
      return { model: { ...model, draft: message.draft } };
    case "InspectTrip":
    case "InspectComments":
      return {
        model: {
          ...model,
          selectedRow: Option.some(message.trip),
          inspectorFocus:
            message._tag === "InspectTrip" ? "details" : "comments",
        },
      };
    case "Close":
      return { model: { ...model, selectedRow: Option.none() } };
    case "CommentWriterChanged":
      if (message.lastPost === model.lastPost) return { model };
      return countComments({
        ...model,
        lastPost: message.lastPost,
        commentCounts: invalidateCommentCounts(model.commentCounts),
      });
    case "RecordBatch":
    case "RecordsFinished": {
      const list = records.update(model.list, message);
      return list === model.list
        ? { model }
        : countComments({
            ...model,
            list,
            previousOrder:
              list.preview._tag === "Loading" ? model.previousOrder : null,
            tools:
              message._tag === "RecordBatch" && model.localQuery
                ? { ...model.tools, selection: null }
                : model.tools,
          });
    }
    case "LoadedCommentCounts": {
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
    }
    case "RetryCommentCounts": {
      return AsyncResult.isFailure(model.commentCounts.data)
        ? countComments(model, true)
        : { model };
    }
    case "TripsScrolled": {
      const { generation, visible } = message;
      if (
        generation !== model.list.loadGeneration ||
        model.list.preview._tag === "Idle"
      )
        return { model };
      return countComments(
        UiStruct.evolve(model, { visible: () => Option.some(visible) }),
      );
    }
  }
}

export function reloadTrips(model: Model, query: typeof TripQuery.Type): Model {
  return {
    ...model,
    draft: null,
    tools: resetTableResult(model.tools),
    query,
    list: records.load(model.list, query),
    previousOrder: null,
    visible: Option.none(),
    selectedRow: Option.none(),
    commentCounts: emptyCommentCounts(model.commentCounts.version),
  };
}

export function applyTripRoute(
  model: Model,
  query: typeof TripQuery.Type,
  preview: string,
): Model {
  if (model.list.preview._tag === "Idle" || !Equal.equals(model.query, query)) {
    const next = reloadTrips({ ...model, localQuery: preview }, query);
    // Only the order may differ. Never carry a preview across filter scopes.
    if (
      model.localQuery !== preview ||
      !Equal.equals({ ...model.query, sort: query.sort }, query)
    )
      return next;
    return {
      ...next,
      previousOrder:
        model.list.preview._tag === "Ready"
          ? { query: model.query, list: model.list }
          : model.previousOrder,
    };
  }
  if (model.localQuery === preview) return model;
  return {
    ...model,
    localQuery: preview,
    previousOrder: null,
    draft: null,
    tools: resetTableResult(model.tools),
    visible: Option.none(),
  };
}
