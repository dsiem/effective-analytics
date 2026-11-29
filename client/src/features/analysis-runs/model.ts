import { UiSchema } from "@effect/ui";
import { Schema } from "effect";
import { Notice } from "../../lib/request-state";
export const Draft = Schema.Struct({
  baselineWeek: Schema.String,
  comparisonWeek: Schema.String,
  minimumTrips: Schema.String,
});
export const WeekField = Schema.Literals(["baselineWeek", "comparisonWeek"]);
export type WeekField = typeof WeekField.Type;

export const Submission = UiSchema.TaggedEnum({
  Ready: { error: Notice },
  Failed: { error: Notice },
  Submitting: {},
});

export const readyToSubmit = (error: Notice = "") =>
  Submission.Ready({ error });

export const Model = Schema.Struct({
  formTrigger: Schema.NullOr(Schema.Literals(["new", "reuse"])),
  draft: Draft,
  submission: Submission,
});
export type Model = typeof Model.Type;

export const defaultDraft: Model["draft"] = {
  baselineWeek: "",
  comparisonWeek: "",
  minimumTrips: "50",
};

export const init = (): Model => ({
  formTrigger: null,
  draft: defaultDraft,
  submission: readyToSubmit(),
});
