import { Html } from "effect/ui/html";
import { Cause, Effect, Layer, Option, Schema, type Scope } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiSchema } from "effect/ui";
import type { Child as ViewChild } from "./primitives.js";
import { card, panelHeader, type H } from "./primitives.js";
import * as RunLifecycle from "./run-lifecycle.js";
import * as RunSubmission from "./run-submission.js";

interface SubmitRunService<Name extends string> {
  readonly runSubmission: Name;
}

const Submission = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: {},
  Failed: { message: Schema.String },
});
/** Compose a submission form, recent run links, and an independently reloadable report. */
export function make<
  Draft,
  Summary,
  Status,
  Report,
  Id extends NonNullable<unknown>,
  E,
  const Name extends string,
  ReadR = never,
  SubmitR = never,
>(options: {
  readonly name: Name;
  readonly draft: Schema.Codec<Draft, unknown>;
  readonly initial: Draft;
  readonly id: Schema.Codec<Id, unknown>;
  readonly summary: Schema.Codec<Summary, unknown>;
  readonly status: Schema.Codec<Status, unknown>;
  readonly report: Schema.Codec<Report, unknown>;
  readonly list: Effect.Effect<readonly NoInfer<Summary>[], string, ReadR>;
  readonly loadStatus: (
    id: Id,
  ) => Effect.Effect<NoInfer<Status>, string, ReadR>;
  readonly phase: (
    status: NoInfer<Status>,
  ) => RunLifecycle.Phase<{ readonly text: string }>;
  readonly loadReport: (id: Id) => Effect.Effect<Report, string, ReadR>;
  readonly idempotency: RunSubmission.Idempotency<Draft, NoInfer<E>>;
  readonly submit: (
    draft: Draft,
    requestId: string,
  ) => Effect.Effect<Id, E, SubmitR>;
  readonly submitError: (error: NoInfer<E>) => string;
  readonly heading: <M>(h: H<M>) => readonly ViewChild<M>[];
  readonly form: <M>(
    h: H<M>,
    draft: Draft,
    changed: (draft: Draft) => M,
    busy: boolean,
  ) => readonly ViewChild<M>[];
  readonly historyEntry: (summary: NoInfer<Summary>) => {
    href: string;
    label: string;
    detail: string;
  };
  readonly result: <M>(
    h: H<M>,
    status: NoInfer<Status>,
    report: Report,
  ) => readonly ViewChild<M>[];
}) {
  const prefix = `@dsiem/workbench-ui/RunPage/${options.name}` as const;
  class History extends Query.Service<History>()(`${prefix}/History`, {
    success: Schema.Array(options.summary),
    error: Schema.String,
    staleTime: 0,
  }) {}
  const lifecycle = RunLifecycle.make({
    name: options.name,
    id: options.id,
    status: options.status,
    statusError: Schema.String,
    report: options.report,
    reportError: Schema.String,
    loadStatus: options.loadStatus,
    loadReport: options.loadReport,
    phase: options.phase,
  });
  const Props = Schema.Struct({
    selected: Schema.NullOr(options.id),
    visit: Schema.Int,
  });
  const selection = ({ selected, visit }: typeof Props.Type) =>
    selected === null ? undefined : { id: selected, visit };
  const M = UiSchema.TaggedEnum({
    Refresh: {},
    RetryStatus: {},
    RetryReport: {},
    Changed: { draft: options.draft },
    Submit: {},
    Submitted: { id: options.id },
    SubmitFailed: { message: Schema.String },
  });
  const Accepted = Schema.TaggedStruct("Accepted", { id: options.id });
  const Model = Schema.Struct({ draft: options.draft, submission: Submission });
  const SubmitRun = Command.Service<SubmitRunService<Name>>()(
    `${prefix}/Submit`,
    {
      args: { draft: options.draft },
      success: Schema.Union([M.cases.Submitted, M.cases.SubmitFailed]),
    },
  );
  const submissionLayer: Layer.Layer<
    SubmitRunService<Name>,
    never,
    Exclude<SubmitR, Scope.Scope>
  > = SubmitRun.toLayer(
    Effect.gen(function* () {
      const context = yield* Effect.context<Exclude<SubmitR, Scope.Scope>>();
      const submit = yield* RunSubmission.make({
        submit: options.submit,
        idempotency: options.idempotency,
        onSettled: History.invalidate({}),
      });
      return ({ draft }) =>
        submit(draft).pipe(
          Effect.provideContext(context),
          Effect.match({
            onSuccess: (id) => M.Submitted({ id }),
            onFailure: (error) =>
              M.SubmitFailed({ message: options.submitError(error) }),
          }),
        );
    }),
  );
  const Refresh = Command.make(`${prefix}/RefreshHistory`, {}, () =>
    History.invalidate().pipe(Effect.as(Component.noop)),
  );
  const sameDraft = Schema.toEquivalence(options.draft);
  const Page: Component.Component<
    Name,
    typeof Props.Type,
    typeof Model.Type,
    typeof M.Type,
    typeof Accepted.Type,
    SubmitRunService<Name> | Exclude<ReadR, Scope.Scope>,
    Html.Elements
  > = Html.component({
    restore: false,
    name: options.name,
    props: Props,
    events: Accepted,
    model: Model,
    message: M,
    queries: {
      history: { query: History, args: () => ({}) },
      ...lifecycle.queries(selection),
    },
  })
    .make({
      init: () => ({ draft: options.initial, submission: Submission.Idle() }),
      update: {
        Refresh: ($) => $.run(Refresh.make()),
        RetryStatus: ($) => {
          const current = selection($.props);
          return current ? $.run(lifecycle.retryStatus(current)) : $.model;
        },
        RetryReport: ($) => {
          const current = selection($.props);
          return current ? $.run(lifecycle.retryReport(current)) : $.model;
        },
        Changed: ($, { draft }) =>
          $.model.submission._tag === "Submitting" ||
          sameDraft($.model.draft, draft)
            ? $.model
            : $.set({ draft, submission: Submission.Idle() }),
        Submit: ($) =>
          $.model.submission._tag === "Submitting"
            ? $.model
            : $.evolve({ submission: Submission.Submitting() }).run(
                SubmitRun.make({ draft: $.model.draft }),
              ),
        Submitted: ($, { id }) =>
          $.evolve({ submission: Submission.Idle() }).emit(
            Accepted.make({ id }),
          ),
        SubmitFailed: ($, { message }) =>
          $.evolve({ submission: Submission.Failed({ message }) }),
      },
      view: (h, model) => {
        const busy = model.submission._tag === "Submitting";
        const failure = (cause: Cause.Cause<string>) =>
          h.p
            .attr("role", "alert")
            .children(
              Option.getOrElse(
                Cause.findErrorOption(cause),
                () => "Request failed",
              ),
            );
        return h.main.children(
          options.heading(h),
          card(h, [
            panelHeader(h, { title: "New run" }),
            h.form
              .on("submit", M.Submit(), { preventDefault: true })
              .class("wb-run-form")
              .children(
                options.form(
                  h,
                  model.draft,
                  (draft) => M.Changed({ draft }),
                  busy,
                ),
                h.button
                  .class("wb-btn wb-btn-primary")
                  .attr("type", "submit")
                  .disabled(busy)
                  .children(busy ? "Running…" : "Start run"),
                model.submission._tag === "Failed" &&
                  h.p.attr("role", "alert").children(model.submission.message),
              ),
          ]),
          h.props.selected !== null &&
            AsyncResult.match(h.queries.status, {
              onInitial: () =>
                h.p.attr("role", "status").children("Loading run…"),
              onFailure: ({ cause }) =>
                h.div
                  .class("wb-contents")
                  .children(
                    failure(cause),
                    h.button
                      .class("wb-btn")
                      .on("click", M.RetryStatus())
                      .children("Retry status"),
                  ),
              onSuccess: ({ value: status }) => {
                const phase = options.phase(status);
                if (phase._tag !== "Ready")
                  return h.p.attr("role", "status").children(phase.text);
                return AsyncResult.match(h.queries.report, {
                  onInitial: () =>
                    h.p.attr("role", "status").children("Loading report…"),
                  onFailure: ({ cause }) =>
                    h.div
                      .class("wb-contents")
                      .children(
                        failure(cause),
                        h.button
                          .class("wb-btn")
                          .on("click", M.RetryReport())
                          .children("Retry report"),
                      ),
                  onSuccess: ({ value }) =>
                    h.div
                      .class("wb-contents")
                      .children(options.result(h, status, value)),
                });
              },
            }),
          card(h, [
            panelHeader(h, {
              title: "Recent runs",
              actions: [
                h.button
                  .class("wb-btn")
                  .on("click", M.Refresh())
                  .disabled(h.queries.history.waiting)
                  .children("Refresh"),
              ],
            }),
            AsyncResult.match(h.queries.history, {
              onInitial: () =>
                h.p.attr("role", "status").children("Loading recent runs…"),
              onFailure: ({ cause }) => failure(cause),
              onSuccess: ({ value }) =>
                value.length
                  ? h.ol.class("wb-run-history").children(
                      value.map((summary) => {
                        const entry = options.historyEntry(summary);
                        return h.li
                          .key(entry.href)
                          .children(
                            h.a.attr("href", entry.href).children(entry.label),
                            h.span(entry.detail),
                          );
                      }),
                    )
                  : h.p("No runs yet."),
            }),
          ]),
        );
      },
    })
    .pipe(
      Component.provide([
        History.toLayer(
          Effect.map(
            Effect.context<Exclude<ReadR, Scope.Scope>>(),
            (context) => () =>
              options.list.pipe(Effect.scoped, Effect.provideContext(context)),
          ),
        ),
        lifecycle.layer,
      ]),
    );
  return { Page, submissionLayer };
}
