import { UiSchema } from "@effect/ui";
import { Option, Schema } from "effect";
import { Id } from "@dsiem/taxi-contracts/schema";
import { Notice } from "../../lib/request-state";
export const Draft = Schema.Struct({
  baselineWeek: Schema.String,
  comparisonWeek: Schema.String,
  minimumTrips: Schema.String,
});
export const WeekField = Schema.Literals(["baselineWeek", "comparisonWeek"]);
export type WeekField = typeof WeekField.Type;

export const Submission = UiSchema.TaggedEnum({
  Ready: { retryId: Schema.Option(Id), error: Notice },
  Submitting: {},
});

export const readyToSubmit = (
  retryId: Option.Option<typeof Id.Type> = Option.none(),
  error: Notice = "",
) => Submission.Ready({ retryId, error });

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
