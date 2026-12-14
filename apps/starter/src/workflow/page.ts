import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  Command,
  Component,
  Query,
  UiHttpApi,
  UiSchema,
  Validation,
} from "effect/ui";
import { Html } from "effect/ui/html";
import { Field, Form } from "effect/ui/kit";
import { HttpApiError } from "effect/http-api";
import { skeleton } from "@effective-analytics/workbench-ui";
import {
  Cancelled,
  withProgress,
} from "@effective-analytics/workbench-ui/query-progress";
import { readView } from "../read-view.js";
import { ApiClient } from "../client.js";
import { AppRoute } from "../navigation.js";
import { api } from "../report.js";
import {
  Change,
  decision,
  matches,
  ownsChange,
  ReviewQueue,
  reviewer,
  subject,
  Ticket,
} from "./api.js";
import "./style.css";

const endpoint = { api, client: ApiClient, group: "reports" } as const;
class Queue extends Query.StreamService<Queue>()("Queue", {
  success: ReviewQueue,
  error: Schema.Union([Schema.String, HttpApiError.Forbidden, Cancelled]),
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(() =>
    ApiClient.use(({ reports }) => reports.reviews()).pipe(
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
  endpoint: "write",
  invalidates: () => [Queue],
}) {}

const refresh = Command.make("RefreshReviews", {}, () =>
  Queue.invalidate().pipe(Effect.as(Component.noop)),
);

const Draft = Validation.make({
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
const empty = Draft.init({ subject: "", reviewer: "" });
const SaveState = UiSchema.TaggedEnum({
  Ready: {},
  Saving: {},
  Saved: { ticket: Ticket },
  Unconfirmed: { change: Change },
  Conflict: {},
  Denied: {},
});
const M = UiSchema.TaggedEnum({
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

// A lost response can still invalidate the queue. Match the exact intent before offering a retry.
function reconcile(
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

function notice(
  h: Html.H<typeof M.Type>,
  state: typeof SaveState.Type,
  waiting: boolean,
) {
  switch (state._tag) {
    case "Ready":
      return null;
    case "Saving":
      return h.p.attr("role", "status").children("Saving…");
    case "Saved":
      return h.p
        .attr("role", "status")
        .children("Saved · ", state.ticket.subject);
    case "Unconfirmed":
      return h.div
        .attr("role", "alert")
        .children(
          "Save unconfirmed. ",
          h.button
            .class("wb-btn")
            .disabled(waiting)
            .on("click", M.Retry())
            .children("Retry save"),
        );
    case "Denied":
      return h.p
        .attr("role", "alert")
        .children(
          "You cannot make this change. Check the reviewer and refresh.",
        );
    case "Conflict":
      return h.p
        .attr("role", "alert")
        .children("Another review was saved first. Check the latest status.");
  }
}

function linkedRows(h: Html.H<typeof M.Type>, group: string | null) {
  return group === null
    ? null
    : h.a
        .attr("href", AppRoute.Rows.href({ search: { group } }))
        .children("View rows · ", group);
}

const busy = (state: typeof SaveState.Type) =>
  state._tag === "Saving" || state._tag === "Unconfirmed";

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
        $.evolve({
          draft: Draft.change($.model.draft, name, value),
          state: SaveState.Ready(),
        }),
      Submit: ($, { id }) => {
        if (busy($.model.state)) return $.model;
        const draft = Draft.submit($.model.draft);
        const { value } = Draft.validate(draft);
        if (Option.isNone(value)) return $.evolve({ draft });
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
          const { fields } = Draft.validate(draft);
          const input = (name: keyof typeof fields, label: string) => {
            const field = fields[name];
            const error =
              field._tag === "Invalid" ? field.errors[0] : undefined;
            return Field(h, {
              key: name,
              props: { invalid: !!error },
              view: (f) =>
                f.root(h.div.class("wb-field")).children(
                  f.label(h.label.class("wb-field-label")).children(label),
                  name === "reviewer" && reviewers
                    ? f
                        .control(h.select.class("wb-input"))
                        .value(field.value)
                        .on("change", ({ value }) => M.Edit({ name, value }))
                        .children(
                          h.option
                            .attr("value", "")
                            .children(
                              reviewers.length
                                ? "Choose a reviewer"
                                : "No reviewers available",
                            ),
                          reviewers.map((label) =>
                            h.option.attr("value", label).children(label),
                          ),
                        )
                    : f
                        .control(h.input.class("wb-input"))
                        .value(field.value)
                        .on("input", ({ value }) => M.Edit({ name, value })),
                  f.error(h.p.class("wb-field-error"))?.children(error),
                ),
            });
          };
          const form = () =>
            Form(h, {
              onEmit: () => M.Submit({ id: crypto.randomUUID() }),
              view: (form) =>
                form
                  .root(h.form)
                  .children(
                    h.fieldset
                      .disabled(busy(state))
                      .children(
                        linkedRows(h, h.props.groupKey),
                        input("subject", "Request"),
                        input("reviewer", "Reviewer"),
                        h.button
                          .class("wb-btn wb-btn-primary")
                          .attr("type", "submit")
                          .children("Send for review"),
                      ),
                  ),
            });
          const review = (ticket: Ticket) =>
            h.article.children(
              h.div.children(
                h.h3.children(ticket.subject),
                linkedRows(h, ticket.groupKey),
                ticket.audit
                  ? h.p
                      .class("wb-muted")
                      .children(
                        "Requested by ",
                        ticket.audit.requester,
                        " · ",
                        new Date(ticket.audit.submittedAt).toLocaleString(),
                        ticket.audit.decidedAt
                          ? " · Decided " +
                              new Date(ticket.audit.decidedAt).toLocaleString()
                          : "",
                      )
                  : null,
                h.p
                  .class("wb-muted")
                  .children(ticket.reviewer, " · ", ticket.status),
              ),
              (ticket.audit?.assignedToMe ?? true) && ticket.status === "Open"
                ? h.div.children(
                    decision.literals.map((status) =>
                      h.button
                        .class(
                          status === "Approved"
                            ? "wb-btn wb-btn-primary"
                            : "wb-btn",
                        )
                        .disabled(busy(state))
                        .on("click", M.Decide({ id: ticket.id, status }))
                        .children(status === "Approved" ? "Approve" : "Return"),
                    ),
                  )
                : null,
            );
          return h.section
            .class("workflow wb-card")
            .children(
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
                    form(),
                    h.a
                      .attr("href", h.props.queueHref)
                      .children("View reviews"),
                  )
                : h.div.children(
                    h.button
                      .class("wb-btn")
                      .disabled(waiting)
                      .on("click", M.Refresh())
                      .children("Refresh reviews"),
                    rows.length
                      ? rows.map(review)
                      : h.p.children("No requests yet."),
                  ),
            );
        },
      });
    },
  })
  .pipe(Component.provide(Layer.merge(Queue.layer, Save.layer)));
