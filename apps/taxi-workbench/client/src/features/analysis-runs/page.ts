import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { FormFocusInvalid } from "effect/ui/kit";
import { Layer, Option, Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { JobRunId } from "@effective-analytics/databricks-jobs/contracts";
import { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import { analysisFormRef, analysisHeadingRef } from "../../app/focus";
import { AppRoute, goTo } from "../../app/route";
import { SubmitAnalysisRun } from "./commands";
import { Message } from "./messages";
import {
  Model,
  init,
  defaultDraft,
  Submission,
  AnalysisForm,
  decodeAnalysisDraft,
} from "./model";
import { analysisRunsView } from "./view";
import { RefreshHistory, RunHistory, runLifecycle } from "./queries";

const Props = Schema.Struct({
  run: Schema.NullOr(JobRunId),
  invalidLink: Schema.Boolean,
  visit: Schema.Int,
  filters: Filters,
  metadata: Schema.NullOr(DatasetMetadata),
});

const selectedVisit = ({ run, visit }: typeof Props.Type) =>
  run === null ? undefined : { id: run, visit };

export const AnalysisRunsPage = Html.component({
  name: "AnalysisRunsPage",
  restore: false,
  props: Props,
  model: Model,
  message: Message,
  queries: {
    history: {
      query: RunHistory,
      restore: false,
      args: ({ props }) => (props.run === null ? {} : undefined),
    },
    ...runLifecycle.queries(selectedVisit),
  },
})
  .make({
    init: ($) =>
      $.set(init()).run(
        HtmlCommand.focus(analysisHeadingRef, () => Component.noop),
      ),
    update: {
      OpenAnalysisForm: ($) =>
        $.evolve({
          formTrigger: "new",
          draft: defaultDraft,
          submission: Submission.Ready(),
        }),
      ReuseAnalysisInputs: ($, { input }) =>
        $.evolve({
          formTrigger: "reuse",
          draft: AnalysisForm.init({
            ...input,
            minimumTrips: String(input.minimumTrips),
          }),
          submission: Submission.Ready(),
        }),
      CloseAnalysisForm: ($) =>
        $.model.submission._tag === "Submitting"
          ? $.model
          : $.evolve({ formTrigger: null }),
      AnalysisFieldChanged: ($, { field, value }) =>
        $.evolve({
          draft: AnalysisForm.change($.model.draft, field, value),
          submission: Submission.Ready(),
        }),
      StartAnalysis: ($) => {
        const { draft, submission } = $.model;
        if (submission._tag === "Submitting") return $.model;
        const input = decodeAnalysisDraft(draft.values);
        if (Option.isNone(input))
          return $.evolve({ draft: AnalysisForm.submit(draft) }).run(
            FormFocusInvalid.make({ ref: analysisFormRef }),
          );
        return $.evolve({ submission: Submission.Submitting() }).run(
          SubmitAnalysisRun.make({ input: input.value }),
        );
      },
      AnalysisSubmitted: ($, { id }) =>
        $.evolve({ formTrigger: null, submission: Submission.Ready() }).run(
          goTo(
            AppRoute.AnalysisRuns({ search: { ...$.props.filters, run: id } }),
          ),
        ),
      SubmissionFailed: ($, { error }) =>
        $.evolve({ submission: Submission.Failed({ error }) }),
      RefreshAnalysisHistory: ($) => $.run(RefreshHistory.make()),
      RetryAnalysisStatus: ($) => {
        const selected = selectedVisit($.props);
        return selected ? $.run(runLifecycle.retryStatus(selected)) : $.model;
      },
      RetryAnalysisReport: ($) => {
        const selected = selectedVisit($.props);
        return selected ? $.run(runLifecycle.retryReport(selected)) : $.model;
      },
    },
    view: (h, model) =>
      analysisRunsView(
        h,
        model,
        h.props,
        h.queries.history,
        h.props.run === null
          ? null
          : {
              id: h.props.run,
              status: h.queries.status,
              report: h.queries.report,
            },
      ),
  })
  .pipe(Component.provide(Layer.merge(RunHistory.layer, runLifecycle.layer)));
