import { ruleLink } from "./rule-workspace";
import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import {
  describe,
  telemetry,
  units,
  versions,
  type Rule,
  type Workspace,
} from "./domain";
import { classificationImpact, impactGroups } from "./rule-impact";
import { exampleVerdict, sampleText } from "./rule-example-view";
import type { Model } from "./model";
import { delta, pipelineIds, type RuleRun } from "./rule-results";

export function definitionChanges<M>(
  h: H<M>,
  before: Rule,
  after: Rule,
  expanded = false,
) {
  const fields = (r: Rule) =>
    [
      ["Name", r.name],
      ["Description", r.description],
      ["Reference SQL", r.referenceSql ?? "No SQL"],
      [
        "Local demo condition",
        r.condition ? describe(r.condition) : "No local demo condition",
      ],
      ["Severity", r.severity],
      ["Resolution", r.autoResolve ?? "Manual triage"],
    ] as const;
  const previous = fields(before);
  const changes = fields(after).flatMap(([label, value], i) => {
    const old = previous[i]![1];
    return old === value
      ? []
      : [
          h.div
            .class("ir-field-change")
            .children(
              h.strong.children(label),
              h.div
                .class("ir-change-pair")
                .children(
                  h.pre.children("Earlier\n" + old),
                  h.pre.children("Latest\n" + value),
                ),
            ),
        ];
  });
  return changes.length
    ? h.details
        .attr("open", expanded ? "" : undefined)
        .children(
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
  run: Pick<
    NonNullable<Model["referenceRun"]>,
    "id" | "baseline" | "outcome" | "exampleId" | "candidate"
  > | null,
  filters: Model["filters"],
  archivedVersion?: number,
) {
  if (!run) return null;
  if (run.outcome === null)
    return h.p
      .attr("role", "status")
      .children(
        run.exampleId === undefined
          ? "Checking retained observations…"
          : "Replaying captured observations…",
      );
  if (typeof run.outcome === "string")
    return h.p
      .attr("id", archivedVersion ? undefined : "row-reference-results")
      .class("iw-error")
      .attr("role", "alert")
      .children(run.outcome);
  const example = w.ruleExamples?.find((e) => e.id === run.exampleId);
  const samples = example?.samples ?? telemetry(w);
  const source = example || archivedVersion ? "captured" : "retained";
  const instances = (label: string, ids: readonly number[], expand = false) =>
    h.details.attr("open", expand ? "" : undefined).children(
      h.summary.children(label + " (" + ids.length + ")"),
      h.ul
        .class("ir-observations")
        .attr("tabindex", "0")
        .attr("aria-label", label + " observations")
        .children(
          ids.map((id) => {
            const {
              at,
              observation: { device, version, signal },
            } = samples[id]!;
            const evidence =
              signal.kind === "log"
                ? signal.line
                : signal.metric +
                  " " +
                  signal.previous +
                  " → " +
                  signal.value +
                  units[signal.metric];
            return h.li.children(
              h.div.children(
                h.strong.children(device),
                h.small.children("#" + id + (version ? " · " + version : "")),
              ),
              h.span.children(evidence),
              h.time.children(
                new Date(at)
                  .toISOString()
                  .replace("T", " ")
                  .replace(/\.\d+Z$/, " UTC"),
              ),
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
    return h.div
      .class("ir-delta")
      .children(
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
        added.length > 0 &&
          instances("Added", added, label === "Reference SQL"),
        removed.length > 0 &&
          instances("Removed", removed, label === "Reference SQL"),
      );
  }
  function report(result: RuleRun) {
    const { error, matches, missing, extra } = result;
    if (error) return h.p.class("iw-error").children(error);
    const mismatch =
      missing && extra && (missing.length > 0 || extra.length > 0);
    return h.div
      .class("ir-run-report")
      .children(
        missing &&
          extra &&
          h.p
            .class(
              !!mismatch && "iw-error",
              !!missing && !mismatch && matches.length > 0 && "ir-agreement",
            )
            .children(
              mismatch
                ? "Local demo · " +
                    missing.length +
                    " missing · " +
                    extra.length +
                    " extra"
                : matches.length
                  ? "Local demo agrees on these observations"
                  : "Local demo and reference found no matches. No positive examples to check.",
            ),
        instances(
          "Reference matches",
          matches,
          !!run?.id && !run.baseline && matches.length > 0,
        ),
        missing &&
          missing.length > 0 &&
          instances("Missing from local demo", missing, true),
        extra &&
          extra.length > 0 &&
          instances("Extra in local demo", extra, true),
      );
  }
  const issues = run.outcome.filter(
    (r) => r.error || r.missing?.length || r.extra?.length || !r.matches.length,
  );
  const ordered = run.id
    ? run.outcome
    : [...issues, ...run.outcome.filter((r) => !issues.includes(r))];
  const history = run.id ? versions(w, run.id) : [];
  const latest = archivedVersion ?? history.at(-1)?.number;
  const baseline = history.find((v) => v.number === run.baseline);
  const family = history.find((v) => v.number === latest)?.rules;
  const impact =
    baseline && family
      ? classificationImpact(baseline.rules, family, run.outcome)
      : null;
  const counts = (outcomes: ReadonlyMap<number, Rule>) => {
    const rules = [...outcomes.values()];
    return [
      rules.length,
      rules.filter((r) => r.severity === "Critical").length,
      rules.filter((r) => r.autoResolve).length,
      new Set(
        [...outcomes.keys()]
          .map((id) => samples[id]?.observation.device)
          .filter(Boolean),
      ).size,
    ];
  };
  const totals = (before: number[], after: number[]) =>
    h.table
      .class("ir-impact-table")
      .attr("aria-label", "Projected classification totals")
      .children(
        h.thead.children(
          h.tr.children(
            [
              source === "captured" ? "Captured sample" : "Retained sample",
              "Earlier",
              archivedVersion ? "Reviewed" : "Latest",
              "Change",
            ].map((label) => h.th.children(label)),
          ),
        ),
        h.tbody.children(
          [
            "Matching openings",
            "Critical",
            "Automatic resolutions",
            "Distinct known devices",
          ].map((label, i) => {
            const change = after[i]! - before[i]!;
            return h.tr.children(
              h.td.children(label),
              h.td.children(String(before[i])),
              h.td.children(String(after[i])),
              h.td.children((change > 0 ? "+" : "") + change),
            );
          }),
        ),
      );
  const policy = (rule: Rule | null) =>
    rule
      ? `${rule.name} · ${rule.severity} · ${rule.autoResolve ? "Resolve: " + rule.autoResolve : "Open for triage"}`
      : "No matching rule";
  return card(
    h,
    [
      example &&
        latest !== undefined &&
        exampleVerdict(h, example, run.outcome, run.baseline, latest),
      baseline &&
        h.section.class("ir-impact").children(
          h.h3.children("Classification impact · reference preview"),
          h.p
            .class("wb-caption")
            .children(
              `Reference SQL estimates outcomes on ${source} observations, including paused rules. Actual deployments, manual overrides and later evidence can differ.`,
            ),
          impact === null
            ? h.p.children(
                "Impact unavailable. Every rule in both versions needs a successful reference check.",
              )
            : h.div.children(
                totals(counts(impact.previous), counts(impact.latest)),
                h.strong.children(
                  `Changed classifications · ${impact.changes.length}`,
                ),
                impactGroups(impact.changes).map(([label, ids]) =>
                  instances(label, ids),
                ),
                !run.outcome.some(
                  (result) =>
                    result.matches.length || result.previous?.matches.length,
                ) &&
                  h.p.children(
                    "No matching observations in either version. This sample provides no positive evidence.",
                  ),
                impact.changes.length > 0 &&
                  h.div.class("ir-impact-scroll").children(
                    h.table.class("ir-impact-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Observation"),
                          h.th.children("Earlier policy"),
                          h.th.children(
                            archivedVersion
                              ? "Reviewed policy"
                              : "Latest policy",
                          ),
                        ),
                      ),
                      h.tbody.children(
                        impact.changes.map((row) =>
                          h.tr.children(
                            h.td.children(
                              `#${row.id} · ${sampleText(samples[row.id]!)}`,
                              samples[row.id]!.incidentIds.map((id) =>
                                h.div.children(
                                  h.a
                                    .class("iw-text-link")
                                    .attr(
                                      "href",
                                      "#telemetry?incident=" +
                                        encodeURIComponent(id),
                                    )
                                    .children(id),
                                ),
                              ),
                            ),
                            h.td

                              .children(policy(row.before)),
                            h.td

                              .children(policy(row.after)),
                          ),
                        ),
                      ),
                    ),
                  ),
              ),
        ),
      panelHeader(h, {
        title: run.baseline
          ? `Family v${run.baseline} → v${latest}`
          : run.candidate
            ? "Draft test"
            : run.id
              ? "Reference results"
              : "Reference checks · " + ordered.length + " rules",
        description: `${samples.length} ${source} observations · Matches before ticket classification · Includes paused rules. Use Pipeline to test an external job.`,
      }),
      ...ordered.map((result) => {
        const rule = (family ?? w.rules).find((r) => r.id === result.id)!;
        const before = result.previous;
        const previousRule = baseline?.rules.find((r) => r.id === result.id);
        return h.section
          .attr("aria-label", "Results for " + rule.name)
          .class("ir-result-section")
          .children(
            run.id
              ? h.strong.children(rule.name)
              : h.a
                  .class("iw-text-link ir-result-link")
                  .attr("href", ruleLink(filters, { id: rule.id }))
                  .children(rule.name),
            previousRule && definitionChanges(h, previousRule, rule),
            before === null && h.p.children("New since v" + run.baseline),
            before &&
              changes(
                "Reference SQL",
                before.error ? null : before.matches,
                result.error ? null : result.matches,
              ),
            before &&
              (pipelineIds(before) || pipelineIds(result)) &&
              changes("Local demo", pipelineIds(before), pipelineIds(result)),
            before
              ? h.div
                  .class("ir-result-pair")
                  .children(
                    h.div.children(
                      h.strong.children("Earlier · v" + run.baseline),
                      report(before),
                    ),
                    h.div.children(
                      h.strong.children(
                        (archivedVersion ? "Reviewed · v" : "Latest · v") +
                          latest,
                      ),
                      report(result),
                    ),
                  )
              : report(result),
          );
      }),
    ],
    "ir-reference",
  ).attr("id", archivedVersion ? undefined : "row-reference-results");
}
