import { Schema as S } from "effect";

export const Conclusion = S.Struct({
  hypothesis: S.String,
  supporting: S.String,
  contrary: S.String,
  recovery: S.String,
  questions: S.String,
});
export type Conclusion = typeof Conclusion.Type;
export const ConclusionEdit = S.Struct({
  baseline: S.Int,
  conclusion: Conclusion,
});
export const emptyConclusion: Conclusion = {
  hypothesis: "",
  supporting: "",
  contrary: "",
  recovery: "",
  questions: "",
};
export const conclusionFields = [
  ["hypothesis", "Likely cause"],
  ["supporting", "Supporting observations"],
  ["contrary", "Contradictory observations"],
  ["recovery", "Recovery"],
  ["questions", "Open questions"],
] as const;
export const conclusionText = (value: Conclusion) =>
  conclusionFields
    .flatMap(([key, label]) =>
      value[key].trim() ? [label + "\n" + value[key].trim()] : [],
    )
    .join("\n\n");
