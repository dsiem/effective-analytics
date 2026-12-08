import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import {
  units,
  type FamilyVersion,
  type RuleExample,
  type Sample,
} from "./domain";
import { investigationLink, M, type Msg } from "./model";
import { expectationResults } from "./rule-examples";
import type { RuleResult } from "./rule-results";
import { linkedText } from "./discussion-view";
import { date } from "./ui";

export function sampleText({
  at,
  observation: { device, version, signal },
}: Sample) {
  const reading =
    signal.kind === "log"
      ? signal.line
      : `${signal.metric} ${signal.previous} → ${signal.value}${units[signal.metric]}`;
  return `${new Date(at)
    .toISOString()
    .replace("T", " ")
    .replace(
      /(\.000)?Z$/,
      " UTC",
    )} · ${device}${version ? " · software " + version : ""} · ${reading}`;
}

export function investigationExamples(
  h: H<Msg>,
  examples: readonly RuleExample[],
  history: readonly FamilyVersion[],
  id: string,
  baseline: number | null,
  busy: boolean,
) {
  const latest = history.at(-1)!;
  const cases = examples.filter((e) =>
    latest.rules.some((r) => r.id === e.ruleId),
  );
  if (!cases.length) return null;
  return card(
    h,
    [
      panelHeader(h, {
        title: "Investigation examples",
        description:
          "Replay captured submissions even after they leave the workspace history. Opening labels apply only to the named rule.",
      }),
      ...cases.map((e) => {
        const rule = latest.rules.find((r) => r.id === e.ruleId)!;
        const labels = new Map(e.expected.map((label) => [label.index, label]));
        const replay = (version: number | null, label: string) =>
          button(h, {
            label,
            disabled: busy,
            onClick: M.RunReferences({
              id,
              baseline: version,
              exampleId: e.id,
            }),
          });
        return h.details
          .key("example-" + e.id)
          .class("ir-example")
          .children(
            h.summary.children(
              e.name +
                " · " +
                rule.name +
                " · " +
                (e.expected.length
                  ? e.expected.length + " labeled"
                  : "Context only"),
            ),
            h.p
              .class("wb-caption")
              .children(
                `Saved with v${e.version} · ${date(e.at)} · Source revision ${e.revision}`,
              ),
            e.notes &&
              h.p
                .class("ir-example-notes")
                .children(linkedText(h, e.notes, true)),
            h.a
              .class("iw-text-link")
              .attr("href", investigationLink(e.filters))
              .children(
                e.incident
                  ? "Revisit " + e.incident + " with current data"
                  : "Revisit fleet investigation with current data",
              ),
            e.pins.map((pin) =>
              h.details.children(
                h.summary.children(pin.title),
                h.p.children(pin.scope),
                h.p.class("ir-example-notes").children(pin.body),
                pin.note && h.p.children(pin.note),
              ),
            ),
            e.samples.length > 0
              ? h.div.children(
                  h.details.children(
                    h.summary.children(
                      "Captured observations (" + e.samples.length + ")",
                    ),
                    h.ol.class("ir-observations").children(
                      e.samples.map((row, index) => {
                        const label = labels.get(index);
                        return h.li.children(
                          h.strong.children(
                            "#" +
                              index +
                              " · " +
                              (!label
                                ? "Context"
                                : label.match
                                  ? "Expect match"
                                  : "Expect no match"),
                          ),
                          sampleText(row),
                        );
                      }),
                    ),
                  ),
                  h.div.class("ir-history-actions").children(
                    replay(baseline, "Replay example"),
                    h.span
                      .class("wb-caption")
                      .children(
                        baseline === null
                          ? "v" + latest.number
                          : `v${baseline} → v${latest.number}`,
                      ),
                    history.length > 2 &&
                      h.details.children(
                        h.summary.children("Other versions"),
                        history
                          .filter(
                            (v) =>
                              v.number !== latest.number &&
                              v.number !== baseline,
                          )
                          .map((v) =>
                            replay(
                              v.number,
                              `Replay v${v.number} against v${latest.number}`,
                            ),
                          ),
                      ),
                  ),
                )
              : h.p.children(
                  "No labeled submissions. These findings provide context only.",
                ),
          );
      }),
    ],
    "ir-review-card",
  );
}

export function exampleVerdict<T>(
  h: H<T>,
  example: RuleExample,
  results: readonly RuleResult[],
  baseline: number | null,
  latest: number,
) {
  const result = results.find((r) => r.id === example.ruleId);
  const before = expectationResults(example, result?.previous);
  const after = expectationResults(example, result);
  const verdict = (row: (typeof after)[number]) =>
    row.passed === null
      ? "Unavailable"
      : (row.passed ? "Pass" : "Fail") +
        " · " +
        (row.actual ? "Matched" : "No match");
  const failures = after.filter((r) => r.passed === false).length;
  const regressions = after.filter(
    (row, i) => row.passed === false && before[i]?.passed === true,
  ).length;
  const fixes = after.filter(
    (row, i) => row.passed === true && before[i]?.passed === false,
  ).length;
  return h.section.class("ir-impact").children(
    h.h3.children("Example · " + example.name),
    h.strong.children(
      after.some((r) => r.passed === null)
        ? "Expectations unavailable"
        : failures
          ? `${failures} of ${after.length} expectations failed`
          : `All ${after.length} expectations passed`,
    ),
    baseline !== null &&
      before.some((row) => row.passed !== null) &&
      after.some((row) => row.passed !== null) &&
      h.p.children(`${fixes} corrected · ${regressions} newly failing`),
    !example.expected.some((row) => row.match) &&
      h.p.children(
        "This example has no expected matches. It tests exclusions only.",
      ),
    h.div.class("ir-impact-scroll").children(
      h.table
        .class("ir-impact-table", "ir-expectations")
        .attr("aria-label", "Opening expectations")
        .children(
          h.thead.children(
            h.tr.children(
              h.th.children("Captured observation"),
              h.th.children("Expected"),
              baseline !== null && h.th.children("v" + baseline),
              h.th.children("v" + latest),
            ),
          ),
          h.tbody.children(
            after.map((row, i) =>
              h.tr.children(
                h.td.children(
                  "#" +
                    row.index +
                    " · " +
                    sampleText(example.samples[row.index]!),
                ),
                h.td

                  .children(row.expected ? "Match" : "No match"),
                baseline !== null &&
                  h.td

                    .children(verdict(before[i]!)),
                h.td.children(verdict(row)),
              ),
            ),
          ),
        ),
    ),
  );
}
