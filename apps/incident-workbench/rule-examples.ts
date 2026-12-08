import {
  sampleLimit,
  telemetry,
  versions,
  type ReviewCheck,
  type RuleExample,
  type RuleExampleInput,
  type Workspace,
} from "./domain.ts";
import type { RuleRun } from "./rule-results.ts";

export function captureExample(
  w: Workspace,
  input: RuleExampleInput,
  ruleId: string,
  version: number,
  id: number,
  at: number,
): RuleExample {
  if (!input.name.trim()) throw Error("Name the investigation example.");
  if (input.incident && !w.incidents.some((i) => i.id === input.incident))
    throw Error("Unknown source incident.");
  if (input.pins.some((pin) => pin.incident !== input.incident))
    throw Error("Use findings from the same investigation.");
  if (input.samples.length > sampleLimit)
    throw Error("This example exceeds the retained observation limit.");
  if (input.samples.length && !input.expected.length)
    throw Error(
      "Label at least one opening or save only the investigation context.",
    );
  const seen = new Set<number>();
  for (const { index } of input.expected) {
    if (!input.samples[index] || seen.has(index))
      throw Error(
        "Each expectation must identify one distinct captured observation.",
      );
    seen.add(index);
  }
  return { ...input, name: input.name.trim(), id, ruleId, version, at };
}

export function replayExample(w: Workspace, id: string, exampleId: number) {
  const example = w.ruleExamples?.find((e) => e.id === exampleId);
  if (
    !example ||
    !versions(w, id)
      .at(-1)
      ?.rules.some((r) => r.id === example.ruleId)
  )
    throw Error("Choose an example from this rule family.");
  if (!example.expected.length)
    throw Error("This investigation contains context only.");
  return example;
}

export function expectationResults(
  example: RuleExample,
  run: RuleRun | null | undefined,
) {
  const matches = run && !run.error ? new Set(run.matches) : null;
  return example.expected.map(({ index, match }) => {
    const actual = matches?.has(index);
    return {
      index,
      expected: match,
      actual,
      passed: actual === undefined ? null : actual === match,
    };
  });
}

// Preserve the inputs behind a decision. Examples already own their frozen rows.
export function recordCheck(w: Workspace, id: string, check: ReviewCheck) {
  const history = versions(w, id);
  const family = history.at(-1)!;
  const baseline = history
    .slice(0, -1)
    .find((v) => v.number === check.baseline);
  if (check.baseline !== null && !baseline)
    throw Error("Choose an earlier version of this family.");
  const example =
    check.exampleId === undefined
      ? undefined
      : replayExample(w, id, check.exampleId);
  const samples = example?.samples ?? telemetry(w);
  if (typeof check.outcome !== "string") {
    const pending = new Set(
      baseline ? family.rules.map((rule) => rule.id) : [example?.ruleId ?? id],
    );
    for (const result of check.outcome) {
      const earlier = baseline?.rules.find((rule) => rule.id === result.id);
      if (!pending.delete(result.id) || result.previous?.id !== earlier?.id)
        throw Error(
          "The comparison does not match the selected rules and versions.",
        );
      for (const run of [result, result.previous]) {
        if (!run) continue;
        for (const ids of [
          run.matches,
          run.missing,
          run.extra,
          run.pipelineOnError,
        ])
          if (ids?.some((index) => !samples[index]))
            throw Error("The comparison refers to an unknown observation.");
      }
    }
    if (pending.size) throw Error("The comparison is missing rule results.");
  }
  return example ? check : { ...check, samples };
}
