import {
  AccessDenied,
  observedRead,
  type Notice,
} from "../../lib/request-state";
import { DialogTrigger, Tooltip } from "effect/ui/kit";
import { Html } from "effect/ui/html";
import { UiSchema } from "effect/ui";
import { analysisHeadingRef } from "../../app/focus";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type {
  JobRunId,
  JobRunState,
  JobRunSummary,
} from "@effective-analytics/databricks-jobs/contracts";
import type {
  RouteReliabilityInput,
  RouteReliabilityReport,
  RouteReliabilityRow,
} from "@effective-analytics/taxi-contracts/route-reliability";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import { AppRoute } from "../../app/route";
import { formatInteger } from "../../lib/format";
import { icon } from "@effective-analytics/ui-controls";
import {
  metricChange,
  seriesChart,
  tableSkeleton,
} from "@effective-analytics/workbench-ui";
import { recordGrid } from "@effective-analytics/table";
import { alert, button, card, panelHeader } from "../../ui/primitives";
import { analysisForm } from "./form-view";
import { Message as M } from "./messages";
import type { Model } from "./model";
import { type RunStatusRead, type HistoryRead } from "./queries";

type H = Html.H<typeof M.Type>;

type SelectedRun = {
  readonly id: JobRunId;
  readonly status: RunStatusRead;
  readonly report: AsyncResult.AsyncResult<
    typeof RouteReliabilityReport.Type,
    Notice
  >;
};
type ViewInputs = {
  readonly invalidLink: boolean;
  readonly filters: Filters;
  readonly metadata:
    | typeof import("@effective-analytics/taxi-contracts/dataset").DatasetMetadata.Type
    | null;
};

const ReuseMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Clicked: {},
});
const ReuseEvent = UiSchema.TaggedEnum({ RequestedReuse: {} });
const ReuseInputs = Html.component({
  name: "ReuseAnalysisInputs",
  restore: false,
  props: Schema.Struct({
    disabled: Schema.Boolean,
    succeeded: Schema.Boolean,
    formOpen: Schema.Boolean,
  }),
  model: Schema.Boolean,
  message: ReuseMessage,
  events: ReuseEvent,
}).make({
  init: () => false,
  update: {
    Opened: () => true,
    Closed: () => false,
    Clicked: ($) => $.emit(ReuseEvent.RequestedReuse()),
  },
  view: (h, open) => {
    const trigger = DialogTrigger(h, {
      element: button(h, {
        label: "Reuse these inputs",
        onClick: ReuseMessage.Clicked(),

        disabled: h.props.disabled,
        size: "small",
      }),
      props: { open: h.props.formOpen, popupId: "analysis-run-form" },
    });
    return !h.props.succeeded
      ? trigger
      : Tooltip(h, {
          props: {
            open,
            disabled: h.props.disabled,
            describesTrigger: true,
            side: "top",
            sideOffset: 8,
          },
          onEmit: {
            RequestedOpen: () => ReuseMessage.Opened(),
            RequestedClose: () => ReuseMessage.Closed(),
          },
          view: (tooltip) =>
            h.div.children(
              tooltip.trigger(trigger),
              tooltip
                .positioner(h.div)
                .children(
                  tooltip
                    .popup(h.div.class("wb-tooltip-panel"))
                    .children("Same question, different week?"),
                ),
            ),
        });
  },
});
function reuseInputs(
  h: H,
  model: Model,
  input: RouteReliabilityInput,
  succeeded: boolean,
) {
  return ReuseInputs(h, {
    props: {
      disabled: model.submission._tag === "Submitting",
      succeeded,
      formOpen: model.formTrigger === "reuse",
    },
    onEmit: {
      RequestedReuse: () => M.ReuseAnalysisInputs({ input }),
    },
  });
}
const states = {
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  canceled: "Canceled",
  unknown: "Status unavailable",
} satisfies Record<JobRunState, string>;

const bands = {
  overnight: "00:00–06:00",
  morning: "06:00–12:00",
  afternoon: "12:00–18:00",
  evening: "18:00–00:00",
} satisfies Record<typeof RouteReliabilityRow.Type.timeBand, string>;

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
// The job measures trips in whole seconds and reports fractional minutes.
function p90Label(minutes: number) {
  const seconds = Math.round(minutes * 60);
  if (minutes > 0 && !seconds) return "<1 s";
  if (seconds < 60) return `${seconds} s`;
  const whole = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${whole} min ${rest} s` : `${whole} min`;
}

const status = (h: H, state: JobRunState) =>
  h.span
    .class("analysis-status")
    .attr("data-state", state)
    .children(states[state]);

const startedBy = (name: string | null) =>
  name ? `Started by ${name}` : "Requester unavailable";

const duration = (start: number, end: number) => {
  const seconds = Math.max(0, Math.floor((end - start) / 1_000));
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const pageHeading = (h: H, text: string) =>
  h.h1
    .ref(analysisHeadingRef)
    .id("analysis-heading")
    .attr("tabindex", "-1")
    .children(text);

const newRun = (h: H, model: Model) =>
  DialogTrigger(h, {
    element: button(h, {
      label: h.span
        .class("inline-flex items-center gap-2")
        .children(icon(h, "plus"), "New run"),
      variant: "primary",
      onClick: M.OpenAnalysisForm(),
      disabled: model.submission._tag === "Submitting",
    }),
    props: { open: model.formTrigger === "new", popupId: "analysis-run-form" },
  });

function historyRow(h: H, run: JobRunSummary, filters: Filters) {
  return h.li.key(String(run.id)).children(
    h.a
      .attr(
        "href",
        AppRoute.print(
          AppRoute.AnalysisRuns({ search: { ...filters, run: run.id } }),
        ),
      )
      .class("analysis-history-link")
      .children(
        h.span.class("analysis-run-id").children(`Run #${run.id}`),
        status(h, run.state),
        h.span
          .class("analysis-start-time")
          .children(
            run.startedAt === null
              ? "Start time unavailable"
              : dateTime.format(run.startedAt),
          ),
        h.span
          .class("analysis-requester")
          .children(
            ...(run.requestedBy
              ? [h.span.class("@min-[40rem]:sr-only").children("Started by ")]
              : []),
            run.requestedBy ?? "Requester unavailable",
          ),
        icon(h, "chevron-right"),
      ),
  );
}

function recentRuns(h: H, recent: HistoryRead, filters: Filters) {
  const { value: data, error } = observedRead(recent);
  const loading = AsyncResult.isWaiting(recent);
  return card(h, [
    panelHeader(h, {
      title: "Recent runs",
      actions: [
        button(h, {
          label: icon(h, "rotate-cw"),
          size: "icon",
          variant: "ghost",
          onClick: M.RefreshAnalysisHistory(),
          busy: loading,
        }).attrs({ "aria-label": "Refresh", title: "Refresh" }),
      ],
    }),
    ...(error
      ? [h.div.class("analysis-panel-body").children(alert(h, error))]
      : []),
    ...(data?.length
      ? [
          h.div
            .class("analysis-history-head")
            .attr("aria-hidden", "true")
            .children(
              ["Run", "Status", "Started", "Started by"].map((label) =>
                h.span.children(label),
              ),
            ),
          h.ul
            .class("analysis-history")
            .children(data.map((run) => historyRow(h, run, filters))),
        ]
      : error
        ? []
        : loading
          ? [
              h.div
                .attr("aria-busy", "true")
                .children(
                  tableSkeleton(
                    h,
                    ["Run", "Status", "Started", "Started by"],
                    5,
                  ),
                ),
            ]
          : [
              h.p
                .class("wb-empty-state")
                .attr("role", "status")
                .children("No runs yet. Start a new run to compare two weeks."),
            ]),
  ]);
}

function reportTable(h: H, report: typeof RouteReliabilityReport.Type) {
  if (!report.rows.length) {
    return h.p
      .class("analysis-panel-body wb-muted text-sm")
      .children("No routes met the minimum trip count in both weeks.");
  }
  const metric = (minutes: number, trips: number) =>
    h.div.children(
      h.span.class("font-semibold tabular-nums").children(p90Label(minutes)),
      h.span.class("analysis-detail").children(`${formatInteger(trips)} trips`),
    );
  return h.div.class("analysis-report-table").children(
    h.details.class("analysis-chart").children(
      h.summary.children("Compare weeks in a chart"),
      seriesChart(h, report.rows.slice(0, 5), {
        title: "P90 trip time for up to five routes with the largest changes",
        kind: "bar",
        label: (row) => `${row.pickupZip} → ${row.dropoffZip}, ${row.timeBand}`,
        series: [
          { name: "Baseline week", value: (row) => row.baselineP90Minutes },
          { name: "Comparison week", value: (row) => row.comparisonP90Minutes },
        ],
        formatValue: p90Label,
      }),
    ),
    recordGrid(h, report.rows, {
      caption: "Route reliability by pickup ZIP, drop-off ZIP, and pickup time",
      scroll: "page",
      headers: [
        "Pickup → Drop-off",
        "Baseline P90",
        "Comparison P90",
        "Change",
      ],
      key: (row) => `${row.pickupZip}-${row.dropoffZip}-${row.timeBand}`,
      cells: (row) => [
        h.div.children(
          h.span
            .class("font-semibold")
            .children(`${row.pickupZip} → ${row.dropoffZip}`),
          h.span.class("analysis-detail").children(bands[row.timeBand]),
        ),
        metric(row.baselineP90Minutes, row.baselineCount),
        metric(row.comparisonP90Minutes, row.comparisonCount),
        metricChange(h, {
          current: row.comparisonP90Minutes,
          reference: row.baselineP90Minutes,
          referenceLabel: "Baseline week",
          better: "lower",
          formatValue: p90Label,
        }),
      ],
    }),
  );
}

const weekStart = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeZone: "UTC",
});

function selectedRun(h: H, model: Model, selected: SelectedRun) {
  const { status: statusRead, report } = selected;
  const {
    value: run,
    timestamp,
    error: statusError,
  } = observedRead(statusRead);
  const checkingStatus = AsyncResult.isWaiting(statusRead);
  const reportData = AsyncResult.isSuccess(report) ? report.value : undefined;
  const reportError = Option.getOrUndefined(AsyncResult.error(report));
  const input = reportData?.input ?? run?.input;
  const terminal =
    run?.state === "succeeded" ||
    run?.state === "failed" ||
    run?.state === "canceled";
  const inputValue = (label: string, value: string) =>
    h.div.children(h.dt.children(label), h.dd.children(value));

  return h.div.class("analysis-report").children(
    h.header
      .class("analysis-report-heading")
      .children(
        h.p.class("analysis-report-type").children("Route reliability"),
        h.div
          .class("analysis-run-title")
          .children(
            pageHeading(h, `Run #${selected.id}`),
            h.span
              .attr("role", "status")
              .children(
                run
                  ? status(h, run.state)
                  : checkingStatus
                    ? "Checking status…"
                    : "Status unavailable",
              ),
          ),
        newRun(h, model),
        ...(timestamp !== undefined && run
          ? [
              h.div
                .class("analysis-run-meta")
                .children(
                  h.span.children(startedBy(run.requestedBy)),
                  ...(run.startedAt !== null
                    ? [
                        h.span.children(dateTime.format(run.startedAt)),
                        h.span.children(
                          `Elapsed ${duration(run.startedAt, run.endedAt ?? timestamp)}`,
                        ),
                      ]
                    : []),
                ),
            ]
          : []),
      ),
    ...(input
      ? [
          card(
            h,
            [
              h.dl
                .class("analysis-input-values")
                .children(
                  inputValue(
                    "Baseline week starts",
                    weekStart.format(new Date(input.baselineWeek)),
                  ),
                  inputValue(
                    "Comparison week starts",
                    weekStart.format(new Date(input.comparisonWeek)),
                  ),
                  inputValue(
                    "Minimum trips per week",
                    formatInteger(input.minimumTrips),
                  ),
                ),
              ...(terminal
                ? [reuseInputs(h, model, input, run.state === "succeeded")]
                : []),
            ],
            "analysis-input-summary",
          ),
        ]
      : []),
    ...(statusError ? [alert(h, statusError)] : []),
    ...((!run && statusError) || run?.state === "unknown"
      ? [
          button(h, {
            label: "Check status",
            size: "small",
            busy: checkingStatus,
            onClick: M.RetryAnalysisStatus(),
          }),
        ]
      : []),
    ...(run?.reason
      ? [
          run.reasonCode === "permission_denied"
            ? alert(h, AccessDenied.make({ message: run.reason }))
            : h.p.class("wb-muted text-sm").children(run.reason),
        ]
      : []),
    ...(run?.state === "running" || run?.state === "queued"
      ? [
          h.p
            .class("wb-muted text-sm")
            .children("The report will appear here when the run finishes."),
        ]
      : []),
    ...(AsyncResult.isWaiting(report) && !reportData
      ? [
          card(h, [
            tableSkeleton(h, [
              "Pickup → Drop-off",
              "Baseline P90",
              "Comparison P90",
              "Change",
            ]),
          ]).attr("aria-busy", "true"),
        ]
      : []),
    ...(reportError
      ? [
          h.div.class("space-y-3").children(
            alert(h, reportError),
            button(h, {
              label: "Retry report",
              size: "small",
              onClick: M.RetryAnalysisReport(),
            }),
          ),
        ]
      : []),
    ...(reportData
      ? [
          card(h, [
            panelHeader(h, {
              title: "Route changes",
              description:
                "P90 is the time within which 90% of trips finish. Routes are ranked by the size of the change in P90, with up to 50 shown.",
            }),
            reportTable(h, reportData),
          ]),
        ]
      : []),
  );
}

export const analysisRunsView = (
  h: H,
  model: Model,
  { filters, metadata, invalidLink }: ViewInputs,
  recent: HistoryRead,
  selected: SelectedRun | null,
) =>
  h.div
    .class("analysis-page")
    .children(
      ...(selected
        ? [selectedRun(h, model, selected)]
        : [
            h.header
              .class("wb-page-title")
              .children(
                h.div.children(
                  pageHeading(h, "Analysis runs"),
                  h.p
                    .class("wb-page-description")
                    .children("Compare route reliability across two weeks."),
                ),
                newRun(h, model),
              ),
            invalidLink &&
              h.div
                .class("mb-4")
                .children(
                  alert(
                    h,
                    "This run link is invalid. Choose a recent run or start a new one.",
                  ),
                ),
            recentRuns(h, recent, filters),
          ]),
      model.formTrigger && analysisForm(h, model, metadata),
    );
