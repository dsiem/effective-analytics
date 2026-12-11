import { RouteReliabilityInput } from "@effective-analytics/taxi-contracts/route-reliability";
import { UiSchema, Validation } from "effect/ui";
import { Schema } from "effect";
import { Notice } from "../../lib/request-state";
const week = {
  required: "Enter a week start.",
  rules: [
    Validation.Rule.fromSchema(
      RouteReliabilityInput.fields.baselineWeek,
      "Enter a valid date in YYYY-MM-DD format.",
    ),
  ],
};
export const AnalysisForm = Validation.make({
  baselineWeek: week,
  comparisonWeek: week,
  minimumTrips: {
    required: "Enter a minimum trip count.",
    rules: [
      [
        (text) =>
          Schema.is(RouteReliabilityInput.fields.minimumTrips)(Number(text)),
        "Enter a whole number of trips from 1 to 9,007,199,254,740,991.",
      ],
    ],
  },
});
export const WeekField = Schema.Literals(["baselineWeek", "comparisonWeek"]);
export type WeekField = typeof WeekField.Type;

export const Submission = UiSchema.TaggedEnum({
  Ready: {},
  Failed: { error: Notice },
  Submitting: {},
});

export const Model = Schema.Struct({
  formTrigger: Schema.NullOr(Schema.Literals(["new", "reuse"])),
  draft: AnalysisForm.State,
  submission: Submission,
});
export type Model = typeof Model.Type;

export const defaultDraft = AnalysisForm.init({
  baselineWeek: "",
  comparisonWeek: "",
  minimumTrips: "50",
});

export const init = (): Model => ({
  formTrigger: null,
  draft: defaultDraft,
  submission: Submission.Ready(),
});
