import { checkRevision } from "./changes";
import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import {
  describe,
  publicationProblem,
  versions,
  type FamilyVersion,
  type Rule,
} from "./domain";
import { M, type Model, type Msg } from "./model";
import { definitionChanges, referenceResults } from "./rule-check-view";
import { investigationExamples } from "./rule-example-view";
import { date, field } from "./ui";
import "./rule-review.css";

const decisions = {
  submit: "Submitted for review",
  changes: "Changes requested",
  publish: "Approved and published",
};

export function stage(version: FamilyVersion) {
  if (version.published) return "Published";
  const review = version.reviews.at(-1);
  return review ? decisions[review.action] : "Draft";
}

function definition(h: H<Msg>, rule: Rule) {
  return h.details
    .class("ir-definition")
    .children(
      h.summary.children(rule.name),
      h.p.children(rule.description || "No description"),
      h.strong.children("Reference SQL"),
      h.pre.children(rule.referenceSql ?? "No reference SQL"),
      h.strong.children("Classification"),
      h.p.children(
        [rule.severity, rule.autoResolve ?? "Manual triage"].join(" · "),
      ),
      rule.condition && h.strong.children("Local demo condition · read-only"),
      rule.condition && h.p.children(describe(rule.condition)),
    );
}

export function reviewPanel(h: H<Msg>, m: Model, id: string) {
  const history = versions(m.snapshot.workspace, id);
  const latest = history.at(-1)!;
  const live = history.findLast((v) => v.published);
  const root = latest.rules.find((r) => r.parentId === null)!;
  const action = latest.reviews.at(-1)?.action;
  const run =
    m.referenceRun?.revision === checkRevision(m.snapshot) &&
    m.referenceRun.id === id &&
    !m.referenceRun.candidate
      ? m.referenceRun
      : null;
  const busy =
    m.referenceRun?.revision === checkRevision(m.snapshot) &&
    m.referenceRun.outcome === null;
  const decide = (action: "submit" | "changes" | "publish") =>
    M.Save({
      change: {
        kind: "review",
        id,
        version: latest.number,
        action,
        reviewer: m.reviewer,
        note: m.reviewNote,
        ...(run?.outcome != null && {
          check: {
            baseline: run.baseline,
            ...(run.exampleId !== undefined && { exampleId: run.exampleId }),
            outcome: run.outcome,
          },
        }),
      },
    });
  const problem = publicationProblem(latest.rules);
  const baseline =
    live && live.number !== latest.number ? live : history.at(-2);
  const evidence = !run
    ? "Reference checks not run"
    : run.outcome === null
      ? "Checking observations…"
      : typeof run.outcome === "string" ||
          run.outcome.some((result) => result.error || result.previous?.error)
        ? "Reference checks contain errors"
        : run.exampleId !== undefined
          ? "Investigation example replayed"
          : "Reference checks completed on retained observations";
  const decision =
    !latest.published &&
    h.section
      .class("ir-decision")
      .attr("aria-label", "Review actions")
      .children(
        h.div
          .class("ir-decision-status")
          .children(
            h.strong.children(
              "Family v" + latest.number + " · " + stage(latest),
            ),
            h.span.class("wb-caption").children(evidence),
            run?.outcome != null &&
              h.span
                .class("wb-caption")
                .children("The current result will be saved with this action."),
            action === "changes" &&
              h.span.children("Save a revised draft to submit again."),
          ),
        !action &&
          button(h, {
            label: "Submit for review",
            variant: "primary",
            disabled: m.saving || busy,
            onClick: decide("submit"),
          }),
        action === "submit" &&
          h.details
            .key(id + "-" + latest.number)
            .class("ir-decision-form")
            .children(
              h.summary
                .class("wb-btn", "wb-btn-primary")
                .children("Review decision"),
              h.div.class("ir-review").children(
                field(
                  h,
                  "Reviewer name",
                  h.input
                    .class("wb-input")
                    .value(m.reviewer)
                    .on("input", (e) =>
                      M.ReviewInput({
                        reviewer: e.value,
                        reviewNote: m.reviewNote,
                      }),
                    ),
                ),
                field(
                  h,
                  "Review note",
                  h.textarea
                    .class("wb-input")
                    .value(m.reviewNote)
                    .on("input", (e) =>
                      M.ReviewInput({
                        reviewer: m.reviewer,
                        reviewNote: e.value,
                      }),
                    ),
                ),
                problem && h.p.children(problem),
                h.p
                  .class("wb-caption")
                  .children(
                    "Publishing marks the definitions ready for engineering. You can publish with incomplete or conflicting checks.",
                  ),
                h.div.class("ir-decision-actions").children(
                  button(h, {
                    label: "Request changes",
                    disabled:
                      m.saving ||
                      busy ||
                      !m.reviewer.trim() ||
                      !m.reviewNote.trim(),
                    onClick: decide("changes"),
                  }),
                  button(h, {
                    label: "Approve and publish",
                    variant: "primary",
                    disabled:
                      m.saving || busy || !!problem || !m.reviewer.trim(),
                    onClick: decide("publish"),
                  }),
                ),
              ),
            ),
      );
  return h.div.class("ir-review-main").children(
    decision,
    investigationExamples(
      h,
      m.snapshot.workspace.ruleExamples ?? [],
      history,
      id,
      baseline?.number ?? null,
      busy,
    ),
    card(
      h,
      [
        panelHeader(h, {
          title: baseline
            ? `${latest.published ? "Published changes" : "Proposed changes"} · v${baseline.number} → v${latest.number}`
            : "First family version",
          description:
            "Review the family before comparing outcomes on retained observations.",
        }),
        h.div.class("ir-definitions").children(
          latest.rules.map((rule) => {
            const previous = baseline?.rules.find(
              (item) => item.id === rule.id,
            );
            if (!previous) return definition(h, rule).attr("open", "");
            return h.section
              .class("ir-definition")
              .children(
                h.h3.children(rule.name),
                definitionChanges(h, previous, rule, true),
              );
          }),
          baseline?.rules
            .filter((rule) => !latest.rules.some((item) => item.id === rule.id))
            .map((rule) => h.p.children("Removed · " + rule.name)),
        ),
      ],
      "ir-review-card",
    ),
    card(
      h,
      [
        panelHeader(h, {
          title: baseline ? "Compare versions" : "Check this version",
          description: baseline
            ? "Run both versions on the same observations. Choose older comparisons in version history."
            : "Check the saved rule against retained observations. Save a new version to compare changes.",
          actions: [
            button(h, {
              label: baseline
                ? `Compare v${baseline.number} with v${latest.number}`
                : "Find instances",
              disabled:
                busy ||
                (!baseline &&
                  !latest.rules.find((r) => r.id === id)?.referenceSql),
              onClick: M.RunReferences({
                id,
                baseline: baseline?.number ?? null,
              }),
            }),
          ],
        }),
      ],
      "ir-review-card",
    ),
    run && referenceResults(h, m.snapshot.workspace, run),
    baseline &&
      card(
        h,
        [
          panelHeader(h, {
            title: "Family definitions",
            description: `${root.name} and its subrules publish together. Open each definition to inspect its reference and classification.`,
          }),
          h.div
            .class("ir-definitions")
            .children(latest.rules.map((r) => definition(h, r))),
        ],
        "ir-review-card",
      ),
    card(
      h,
      [
        panelHeader(h, {
          title: "Version history",
          description: "Decisions are attached to a specific family version.",
        }),
        ...history.toReversed().map((v) =>
          h.section.class("ir-history-entry").children(
            h.div
              .class("ir-history-heading")
              .children(
                h.strong.children(`v${v.number} · ${stage(v)}`),
                h.span
                  .class("wb-caption")
                  .children(v.at === null ? "" : date(v.at)),
              ),
            v.reviews.map((review) =>
              h.div.children(
                h.p.children(
                  [
                    decisions[review.action],
                    review.reviewer,
                    date(review.at),
                    review.note,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
                savedEvidence(h, m, id, v.number, review),
              ),
            ),
            v !== latest &&
              h.div.class("ir-history-actions").children(
                h.details.children(
                  h.summary.children("Saved definitions"),
                  v.rules.map((r) => definition(h, r)),
                ),
                v.number !== baseline?.number &&
                  button(h, {
                    label: `Compare v${v.number} with v${latest.number}`,
                    disabled: busy,
                    onClick: M.RunReferences({ id, baseline: v.number }),
                  }),
              ),
          ),
        ),
      ],
      "ir-review-card",
    ),
  );
}

function savedEvidence(
  h: H<Msg>,
  m: Model,
  id: string,
  version: number,
  review: FamilyVersion["reviews"][number],
) {
  const check = review.check;
  if (!check) return null;
  const key = [id, version, review.action].join("/");
  const open = m.openReviewCheck === key;
  const workspace = m.snapshot.workspace;
  return h.div.children(
    button(h, {
      label: open ? "Hide saved review evidence" : "Show saved review evidence",
      onClick: M.ShowReviewCheck({ key: open ? null : key }),
    }),
    open &&
      referenceResults(
        h,
        check.samples ? { ...workspace, samples: check.samples } : workspace,
        { ...check, id },
        version,
      ),
  );
}
