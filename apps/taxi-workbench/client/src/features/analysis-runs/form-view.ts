import {
  CalendarRange,
  dateField,
  field,
} from "@effective-analytics/ui-controls";
import { dialog, dialogHeader } from "../../ui/dialog";
import { analysisFormRef } from "../../app/focus";
import { alert, button } from "../../ui/primitives";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";
import { AnalysisForm, type Model, type WeekField } from "./model";

type H = Html.H<typeof M.Type>;

export function analysisForm(
  h: H,
  model: Model,
  metadata:
    | typeof import("@effective-analytics/taxi-contracts/dataset").DatasetMetadata.Type
    | null,
) {
  const busy = model.submission._tag === "Submitting";
  const { fields } = AnalysisForm.validate(model.draft);
  const errorFor = (key: keyof typeof fields) => {
    const field = fields[key];
    return field._tag === "Invalid" ? field.errors[0] : undefined;
  };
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
      value: fields[key].value,
      error: errorFor(key),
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
    className: "wb-dialog-panel analysis-dialog",
    children: (title) => [
      dialogHeader(h, {
        title: title.children("New analysis run"),
        description:
          "Compare route travel times using the trips available in two seven-day windows. Windows at the edge of the dataset may be incomplete.",
        onClose: M.CloseAnalysisForm(),
        disabled: busy,
      }),
      h.form
        .ref(analysisFormRef)
        .attr("novalidate", "")
        .on("submit", M.StartAnalysis())
        .children(
          h.fieldset
            .class("wb-dialog-body analysis-form-fields")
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
                value: fields.minimumTrips.value,
                error: errorFor("minimumTrips"),
                onInput: (value) =>
                  M.AnalysisFieldChanged({ field: "minimumTrips", value }),
                control: (element) =>
                  element
                    .attr("min", "1")
                    .attr("step", "1")
                    .attr("required", ""),
              }),
            ),
          ...(model.submission._tag === "Failed"
            ? [
                h.div
                  .class("analysis-panel-body")
                  .children(alert(h, model.submission.error)),
              ]
            : []),
          h.div.class("wb-dialog-footer").children(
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
