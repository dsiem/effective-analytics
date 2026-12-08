import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import {
  describe,
  telemetry,
  versions,
  type Rule,
  type Workspace,
} from "./domain";
import type { Model } from "./model";
import { delta, pipelineIds, type RuleRun } from "./rule-results";

function definitionChanges<M>(h: H<M>, before: Rule, after: Rule) {
  const fields = (r: Rule) =>
    [
      ["Name", r.name],
      ["Description", r.description],
      ["Reference SQL", r.referenceSql ?? "No SQL"],
      ["Pipeline", r.condition ? describe(r.condition) : "No pipeline"],
      ["Severity", r.severity],
      ["Resolution", r.autoResolve ?? "Manual triage"],
    ] as const;
  const previous = fields(before);
  const changes = fields(after).flatMap(([label, value], i) => {
    const old = previous[i]![1];
    return old === value
      ? []
      : [
          h.div.children(
            h.strong.children(label),
            h.pre.children("Earlier\n" + old),
            h.pre.children("Latest\n" + value),
          ),
        ];
  });
  return changes.length
    ? h.details.children(
        h.summary.children("Definition changes (" + changes.length + ")"),
        changes,
      )
    : h.p.children(
        "This definition is unchanged. Inherited conditions can still affect its matches.",
      );
}

export function referenceResults<M>(
  h: H<M>,
  w: Workspace,
  run: Model["referenceRun"],
) {
  if (!run) return null;
  if (run.outcome === null)
    return h.p
      .attr("role", "status")
      .children("Checking retained observations…");
  if (typeof run.outcome === "string")
    return h.p
      .attr("id", "row-reference-results")
      .class("iw-error")
      .attr("role", "alert")
      .children(run.outcome);
  const samples = telemetry(w);
  const instances = (label: string, ids: readonly number[]) =>
    h.details.children(
      h.summary.children(label + " (" + ids.length + ")"),
      h.ul.children(
        ids.map((id) => {
          const {
            at,
            observation: { device, version, signal },
          } = samples[id]!;
          const evidence =
            signal.kind === "log"
              ? signal.line
              : signal.metric + " " + signal.previous + " → " + signal.value;
          return h.li.children(
            "#" +
              id +
              " · " +
              new Date(at).toISOString() +
              " · " +
              device +
              " · " +
              version +
              " · " +
              evidence,
          );
        }),
      ),
    );
  function changes(
    label: string,
    before: readonly number[] | null,
    after: readonly number[] | null,
  ) {
    if (!before || !after)
      return h.p.children(label + " comparison unavailable");
    const { added, removed, common } = delta(before, after);
    return h.div.children(
      h.strong.children(
        label +
          " · " +
          added.length +
          " added · " +
          removed.length +
          " removed · " +
          common +
          " unchanged",
      ),
      added.length > 0 && instances("Added", added),
      removed.length > 0 && instances("Removed", removed),
    );
  }
  function report(result: RuleRun) {
    const { error, matches, missing, extra } = result;
    if (error) return h.p.class("iw-error").children(error);
    const mismatch =
      missing && extra && (missing.length > 0 || extra.length > 0);
    return h.div.children(
      h.p
        .class(!!mismatch && "iw-error")
        .children(
          !missing || !extra
            ? "No pipeline for this rule or an ancestor"
            : mismatch
              ? missing.length + " missing · " + extra.length + " extra"
              : matches.length
                ? "Pipeline agrees on these observations"
                : "Neither found a match. No positive examples to check.",
        ),
      instances("Reference matches", matches),
      missing &&
        missing.length > 0 &&
        instances("Missing from pipeline", missing),
      extra && extra.length > 0 && instances("Extra in pipeline", extra),
    );
  }
  const history = run.id ? versions(w, run.id) : [];
  const latest = history.at(-1)?.number;
  const baseline = history.find((v) => v.number === run.baseline);
  return card(
    h,
    [
      panelHeader(h, {
        title: run.baseline
          ? `Family v${run.baseline} → v${latest}`
          : "Reference results",
        description: `Checked the latest definitions on ${samples.length} retained observations, including paused rules. Matches identify opening observations before ticket classification. The reporting period only filters tickets.`,
      }),
      ...run.outcome.map((result) => {
        const rule = w.rules.find((r) => r.id === result.id)!;
        const before = result.previous;
        const previousRule = baseline?.rules.find((r) => r.id === result.id);
        return h.section
          .attr("aria-label", "Results for " + rule.name)
          .children(
            h.strong.children(rule.name),
            previousRule && definitionChanges(h, previousRule, rule),
            before === null && h.p.children("New since v" + run.baseline),
            before &&
              changes(
                "Reference",
                before.error ? null : before.matches,
                result.error ? null : result.matches,
              ),
            before &&
              changes("Pipeline", pipelineIds(before), pipelineIds(result)),
            before &&
              h.details.children(
                h.summary.children("Earlier results · v" + run.baseline),
                report(before),
              ),
            before && h.strong.children("Latest · v" + latest),
            report(result),
          );
      }),
    ],
    "ir-reference",
  ).attr("id", "row-reference-results");
}
