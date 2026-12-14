import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiHttpApi } from "effect/ui";
import { Html } from "effect/ui/html";
import { HttpApiError } from "effect/http-api";
import { skeleton } from "@effective-analytics/workbench-ui";
import {
  Cancelled,
  withProgress,
} from "@effective-analytics/workbench-ui/query-progress";
import { readView } from "../read-view.js";
import { ApiClient } from "../client.js";
import { api } from "../report.js";
import { type Change, ReviewQueue } from "./api.js";
import {
  busy,
  Draft,
  empty,
  Message as M,
  reconcile,
  SaveState,
} from "./model.js";
import { notice, requestForm, reviewList } from "./views.js";
import "./style.css";

const endpoint = { api, client: ApiClient, group: "reviews" } as const;
class Queue extends Query.StreamService<Queue>()("Queue", {
  success: ReviewQueue,
  error: Schema.Union([Schema.String, HttpApiError.Forbidden, Cancelled]),
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(() =>
    ApiClient.use(({ reviews }) => reviews.list()).pipe(
      Effect.mapError((error) =>
        error._tag === "Forbidden" ? error : "Could not load requests.",
      ),
      withProgress("requests"),
      Stream.fromEffect,
    ),
  );
}
class Save extends UiHttpApi.CommandService<Save>()("Save", {
  ...endpoint,
  endpoint: "save",
  invalidates: () => [Queue],
}) {}

const refresh = Command.make("RefreshReviews", {}, () =>
  Queue.invalidate().pipe(Effect.as(Component.noop)),
);

const save = (payload: Change) =>
  Save.make({ payload }).pipe(
    Command.match({
      onSuccess: (ticket) =>
        M.Finished({ change: payload, result: SaveState.Saved({ ticket }) }),
      onFailure: (error) =>
        M.Finished({
          change: payload,
          result:
            error._tag === "Forbidden"
              ? SaveState.Denied()
              : error._tag === "Conflict"
                ? SaveState.Conflict()
                : SaveState.Unconfirmed({ change: payload }),
        }),
    }),
  );

export const Workflow = Html.component({
  name: "Workflow",
  props: Schema.Struct({
    screen: Schema.NullOr(Schema.Literals(["Request", "Reviews"])),
    groupKey: Schema.NullOr(Schema.String),
    queueHref: Schema.String,
  }),
  restore: false,
  model: Schema.Struct({ draft: Draft.State, state: SaveState }),
  message: M,
  queries: {
    queue: {
      query: Queue,
      onChange: () => M.QueueChanged(),
      args: ({ props }) => (props.screen ? {} : undefined),
      restore: false,
      dropPrevious: true,
    },
  },
})
  .make({
    init: () => ({ draft: empty, state: SaveState.Ready() }),
    update: {
      Edit: ($, { name, value }) =>
        busy($.model.state)
          ? $.model
          : $.evolve({
              draft: Draft.change($.model.draft, name, value),
              state: SaveState.Ready(),
            }),
      Submit: ($, { id }) => {
        if (busy($.model.state)) return $.model;
        const draft = Draft.submit($.model.draft);
        const { value } = Draft.validate(draft);
        if (Option.isNone(value)) return $.evolve({ draft });
        const current = AsyncResult.value($.queries.queue);
        if (Option.isNone(current)) return $.model;
        const { reviewers } = current.value;
        if (reviewers && !reviewers.includes(value.value.reviewer))
          return $.model;
        return $.evolve({ draft, state: SaveState.Saving() }).run(
          save({
            _tag: "Submit",
            id,
            groupKey: $.props.groupKey,
            ...value.value,
          }),
        );
      },
      Decide: ($, { id, status }) =>
        busy($.model.state)
          ? $.model
          : $.evolve({ state: SaveState.Saving() }).run(
              save({ _tag: "Decide", id, status }),
            ),
      Finished: ($, { change, result }) =>
        reconcile(
          result._tag === "Saved" && change._tag === "Submit"
            ? empty
            : $.model.draft,
          result,
          $.queries.queue,
        ),
      QueueChanged: ($) =>
        reconcile($.model.draft, $.model.state, $.queries.queue),
      Retry: ($) =>
        $.model.state._tag === "Unconfirmed"
          ? $.evolve({ state: SaveState.Saving() }).run(
              save($.model.state.change),
            )
          : $.model,
      Refresh: ($) => $.run(refresh.make()),
    },
    view: (h, { draft, state }) => {
      if (!h.props.screen) return h.div;
      const editing = h.props.screen === "Request";
      const title = editing ? "New request" : "Reviews";
      return readView(h, h.queries.queue, {
        label: "Requests",
        retry: M.Refresh(),
        forbidden: "Reviews are unavailable for this account or deployment.",
        loading: () =>
          h.section
            .class("workflow wb-card")
            .attr("aria-busy", "true")
            .children(
              h.h2.children(title),
              Array.from({ length: editing ? 2 : 4 }, () =>
                h.p.children(
                  skeleton(h, editing ? "min(100%, 32rem)" : "75%", "2.5rem"),
                ),
              ),
            ),
        show: ({ tickets: rows, reviewers }, waiting, cancelled) => {
          return h.section.class("workflow wb-card").children(
            h.p
              .class("wb-muted")
              .children(
                reviewers
                  ? "Lakebase · Your requests and assignments"
                  : "Local demo · SQLite",
              ),
            h.h2.children(title),
            cancelled && !waiting
              ? h.p
                  .attr("role", "status")
                  .children("Refresh cancelled. Showing previous results.")
              : null,
            notice(h, state, waiting),
            editing
              ? h.div.children(
                  requestForm(h, {
                    draft,
                    state,
                    groupKey: h.props.groupKey,
                    reviewers,
                    waiting,
                  }),
                  h.a.attr("href", h.props.queueHref).children("View reviews"),
                )
              : h.div.children(
                  h.button
                    .class("wb-btn")
                    .disabled(waiting)
                    .on("click", M.Refresh())
                    .children("Refresh reviews"),
                  reviewList(h, rows, state),
                ),
          );
        },
      });
    },
  })
  .pipe(Component.provide(Layer.merge(Queue.layer, Save.layer)));
