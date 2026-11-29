import { Html } from "@effect/ui/html";
import type { WorkflowCommand } from "./workflow-command.js";
import { Cause, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiSchema } from "@effect/ui";
import type { Child as ViewChild } from "./primitives.js";
import { card, panelHeader, type H } from "./primitives.js";

type Request<A> = Effect.Effect<A, string>;

const Submission = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: {},
  Failed: { id: Schema.String, message: Schema.String },
});
const runMessages = <Draft>(draft: Schema.Codec<Draft>) =>
  UiSchema.TaggedEnum({
    Refresh: {},
    RetryReport: {},
    Changed: { draft },
    Submit: {},
    Submitted: { href: Schema.String },
    SubmitFailed: { id: Schema.String, message: Schema.String },
  });
type RunModel<Draft> = {
  readonly draft: Draft;
  readonly submission: typeof Submission.Type;
};
type RunMessage<Draft> = ReturnType<typeof runMessages<Draft>>["Type"];

/** Compose a submission form, recent run links, and an independently reloadable report. */
export function createRunPage<Draft, Run, Report>(options: {
  readonly name: string;
  readonly draft: Schema.Codec<Draft>;
  readonly initial: Draft;
  readonly run: Schema.Codec<Run>;
  readonly report: Schema.Codec<Report>;
  readonly list: Request<readonly Run[]>;
  readonly selection: Request<{
    readonly run: Run;
    readonly report: Report;
  }> | null;
  readonly submit: (draft: Draft, requestId: string) => Request<string>;
  readonly heading: <M>(h: H<M>) => readonly ViewChild<M>[];
  readonly form: <M>(
    h: H<M>,
    draft: Draft,
    changed: (draft: Draft) => M,
    busy: boolean,
  ) => readonly ViewChild<M>[];
  readonly historyEntry: (run: Run) => {
    href: string;
    label: string;
    detail: string;
  };
  readonly result: <M>(
    h: H<M>,
    run: Run,
    report: Report,
  ) => readonly ViewChild<M>[];
}): Component.Component<
  string,
  {},
  RunModel<Draft>,
  RunMessage<Draft>,
  never,
  never,
  Html.Elements
> {
  const runs = Schema.Array(options.run);
  const report = Schema.Struct({ run: options.run, report: options.report });
  class History extends Query.Service<History>()(options.name + "/history", {
    success: runs,
    error: Schema.String,
    staleTime: 0,
  }) {}
  class ReportData extends Query.Service<ReportData>()(
    options.name + "/report",
    {
      success: report,
      error: Schema.String,
      staleTime: 0,
    },
  ) {}
  const M = runMessages(options.draft);
  const Model = Schema.Struct({ draft: options.draft, submission: Submission });
  const SubmitAnalysis = Command.Service<WorkflowCommand<"SubmitAnalysis">>()(
    "SubmitAnalysis",
    {
      args: { draft: options.draft, retryId: Schema.NullOr(Schema.String) },
      success: Schema.Union([M.cases.Submitted, M.cases.SubmitFailed]),
    },
  );
  const submitLayer = SubmitAnalysis.toLayer(({ draft, retryId }) =>
    Effect.gen(function* () {
      const id = retryId ?? crypto.randomUUID();
      return yield* options.submit(draft, id).pipe(
        Effect.match({
          onSuccess: (href) => M.Submitted({ href }),
          onFailure: (message) => M.SubmitFailed({ id, message }),
        }),
      );
    }),
  );
  const Refresh = Command.make("RefreshRunHistory", {}, () =>
    History.invalidate().pipe(Effect.as(Component.noop)),
  );
  const Retry = Command.make("RetrySelectedReport", {}, () =>
    ReportData.invalidate().pipe(Effect.as(Component.noop)),
  );
  const Navigate = Command.make(
    "OpenReport",
    { args: { href: Schema.String } },
    ({ href }) =>
      Effect.sync(() => window.location.assign(href)).pipe(
        Effect.as(Component.noop),
      ),
  );
  const sameDraft = Schema.toEquivalence(options.draft);
  return Html.component({
    restore: false,
    name: options.name,
    model: Model,
    message: M,
    queries: {
      history: { query: History, args: () => ({}) },
      report: {
        query: ReportData,
        args: () => (options.selection ? {} : undefined),
      },
    },
  })
    .make({
      init: () => ({ draft: options.initial, submission: Submission.Idle() }),
      update: {
        Refresh: ($) => $.run(Refresh.make()),
        RetryReport: ($) => $.run(Retry.make()),
        Changed: ($, { draft }) =>
          $.model.submission._tag === "Submitting" ||
          sameDraft($.model.draft, draft)
            ? $.model
            : $.set({ draft, submission: Submission.Idle() }),
        Submit: ($) =>
          $.model.submission._tag === "Submitting"
            ? $.model
            : $.evolve({ submission: Submission.Submitting() }).run(
                SubmitAnalysis.make({
                  draft: $.model.draft,
                  retryId:
                    $.model.submission._tag === "Failed"
                      ? $.model.submission.id
                      : null,
                }),
              ),
        Submitted: ($, { href }) =>
          $.evolve({ submission: Submission.Idle() }).run(
            Navigate.make({ href }),
          ),
        SubmitFailed: ($, { id, message }) =>
          $.evolve({ submission: Submission.Failed({ id, message }) }),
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
              .class("run-form")
              .children(
                options.form(
                  h,
                  model.draft,
                  (draft) => M.Changed({ draft }),
                  busy,
                ),
                h.button
                  .attr("type", "submit")
                  .disabled(busy)
                  .children(busy ? "Running…" : "Run analysis"),
                model.submission._tag === "Failed" &&
                  h.p.attr("role", "alert").children(model.submission.message),
              ),
          ]),
          options.selection &&
            AsyncResult.match(h.queries.report, {
              onInitial: () =>
                h.p.attr("role", "status").children("Loading report…"),
              onFailure: ({ cause }) =>
                h.div
                  .class("contents")
                  .children(
                    failure(cause),
                    h.button
                      .on("click", M.RetryReport())
                      .children("Retry report"),
                  ),
              onSuccess: ({ value }) =>
                h.div
                  .class("contents")
                  .children(options.result(h, value.run, value.report)),
            }),
          card(h, [
            panelHeader(h, {
              title: "Recent runs",
              actions: [
                h.button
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
                  ? h.ol.class("run-history").children(
                      value.map((run) => {
                        const entry = options.historyEntry(run);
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
        History.toLayer(() => options.list),
        ReportData.toLayer(() => options.selection ?? Effect.never),
        submitLayer,
      ]),
    );
}
