import { Component } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Filters } from "@dsiem/taxi-contracts/filters";
import { JobRunId, AnalysisInput } from "@dsiem/taxi-contracts/analysis-runs";
import { DatasetMetadata } from "@dsiem/taxi-contracts/dataset";
import { analysisHeadingRef } from "../../app/focus";
import { AppRoute, goTo } from "../../app/route";
import { SubmitAnalysisRun } from "./commands";
import { Message } from "./messages";
import { Model, init, defaultDraft, Submission, readyToSubmit } from "./model";
import {
  RefreshHistory,
  RetryReport,
  RetryStatus,
  RunHistory,
  RunReport,
  RunStatus,
} from "./queries";
import { analysisRunsView } from "./view";

export const AnalysisRunsPage = Html.component({
  name: "AnalysisRunsPage",
  restore: false,
  props: Schema.Struct({
    run: Schema.NullOr(JobRunId),
    visit: Schema.Int,
    filters: Filters,
    metadata: Schema.NullOr(DatasetMetadata),
  }),
  model: Model,
  message: Message,
  queries: {
    history: {
      query: RunHistory,
      restore: false,
      args: ({ props }) => (props.run === null ? {} : undefined),
    },
    status: {
      query: RunStatus,
      restore: false,
      dropPrevious: true,
      args: ({ props }) =>
        props.run === null ? undefined : { id: props.run, visit: props.visit },
    },
    report: {
      query: RunReport,
      restore: false,
      dropPrevious: true,
      args: ({ queries, props }) =>
        AsyncResult.isSuccess(queries.status) &&
        queries.status.value.state === "succeeded"
          ? { id: queries.status.value.id, visit: props.visit }
          : undefined,
    },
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
          submission: readyToSubmit(),
        }),
      ReuseAnalysisInputs: ($, { input }) =>
        $.evolve({
          formTrigger: "reuse",
          draft: { ...input, minimumTrips: String(input.minimumTrips) },
          submission: readyToSubmit(),
        }),
      CloseAnalysisForm: ($) =>
        $.model.submission._tag === "Submitting"
          ? $.model
          : $.evolve({ formTrigger: null }),
      AnalysisFieldChanged: ($, { field, value }) =>
        $.evolve({
          draft: { ...$.model.draft, [field]: value },
          submission: readyToSubmit(),
        }),
      StartAnalysis: ($) => {
        const { draft, submission } = $.model;
        if (submission._tag === "Submitting") return $.model;
        const input = Schema.decodeUnknownOption(AnalysisInput)({
          ...draft,
          minimumTrips: Number(draft.minimumTrips),
        });
        if (Option.isNone(input))
          return $.evolve({
            submission: readyToSubmit(
              Option.none(),
              "Enter two valid week starts and a positive whole number of trips.",
            ),
          });
        return $.evolve({ submission: Submission.Submitting() }).run(
          SubmitAnalysisRun.make({
            input: input.value,
            retryId: submission.retryId,
          }),
        );
      },
      AnalysisSubmitted: ($, { id }) =>
        $.evolve({ formTrigger: null, submission: readyToSubmit() }).run(
          goTo(
            AppRoute.AnalysisRuns({ search: { ...$.props.filters, run: id } }),
          ),
        ),
      SubmissionFailed: ($, { requestId, error }) =>
        $.evolve({ submission: readyToSubmit(Option.some(requestId), error) }),
      RefreshAnalysisHistory: ($) => $.run(RefreshHistory.make()),
      RetryAnalysisStatus: ($) =>
        $.props.run === null
          ? $.model
          : $.run(RetryStatus.make({ id: $.props.run, visit: $.props.visit })),
      RetryAnalysisReport: ($) =>
        $.props.run === null
          ? $.model
          : $.run(RetryReport.make({ id: $.props.run, visit: $.props.visit })),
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
              detail: h.queries.status,
              report: h.queries.report,
            },
      ),
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(
        SubmitAnalysisRun.layer,
        RunHistory.layer,
        RunStatus.layer,
        RunReport.layer,
      ),
    ),
  );
