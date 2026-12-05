import { CalendarRange, dateField } from "@dsiem/workbench-ui/filters";
import { dialog } from "../../ui/dialog";
import { field } from "@dsiem/workbench-ui/filters";
import { alert, button } from "../../ui/primitives";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";
import type { Model, WeekField } from "./model";

type H = Html.H<typeof M.Type>;

export function analysisForm(
  h: H,
  model: Model,
  metadata:
    | typeof import("@dsiem/taxi-contracts/dataset").DatasetMetadata.Type
    | null,
) {
  const busy = model.submission._tag === "Submitting";
  const week = (
    key: WeekField,
    id: string,
    label: string,
    calendarLabel: string,
  ) =>
    dateField(h, {
      id,
      label,
      calendarLabel,
      value: model.draft[key],
      bounds: metadata
        ? CalendarRange.Bounded({
            minDate: metadata.from,
            maxDate: metadata.to,
          })
        : CalendarRange.Unbounded(),
      autoFocus: key === "baselineWeek",
      onInput: (value) => M.AnalysisFieldChanged({ field: key, value }),
    });

  return dialog(h, {
    id: "analysis-run-form",
    onClose: M.CloseAnalysisForm(),
    className: "dialog-panel analysis-dialog",
    children: (title) => [
      h.div
        .class("dialog-header")
        .children(
          title.children("New analysis run"),
          h.p
            .class("muted text-sm mt-2")
            .children(
              "Compare route travel times across two seven-day windows.",
            ),
        ),
      h.form
        .attr("novalidate", "")
        .on("submit", M.StartAnalysis())
        .children(
          h.fieldset
            .class("analysis-form-fields")
            .disabled(busy)
            .children(
              week(
                "baselineWeek",
                "analysis-baseline-week",
                "Baseline week starts",
                "Choose baseline week start",
              ),
              week(
                "comparisonWeek",
                "analysis-comparison-week",
                "Comparison week starts",
                "Choose comparison week start",
              ),
              field(h, {
                id: "analysis-minimum-trips",
                label: "Minimum trips per week",
                type: "number",
                value: model.draft.minimumTrips,
                onInput: (value) =>
                  M.AnalysisFieldChanged({ field: "minimumTrips", value }),
                control: (element) =>
                  element
                    .attr("min", "1")
                    .attr("step", "1")
                    .attr("required", ""),
              }),
            ),
          ...(!busy && model.submission.error
            ? [
                h.div
                  .class("analysis-panel-body")
                  .children(alert(h, model.submission.error)),
              ]
            : []),
          h.div.class("dialog-footer").children(
            button(h, {
              label: "Cancel",
              onClick: M.CloseAnalysisForm(),
              disabled: busy,
            }),
            button(h, {
              label: busy
                ? "Starting…"
                : model.submission._tag === "Failed"
                  ? "Retry submission"
                  : "Run analysis",
              type: "submit",
              variant: "primary",
              disabled: busy,
            }),
          ),
        ),
    ],
  });
}
