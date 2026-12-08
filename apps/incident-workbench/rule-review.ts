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
import { date, field } from "./ui";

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
  return h.details.children(
    h.summary.children(rule.name),
    h.p.children(rule.description),
    h.pre.children(rule.referenceSql ?? "No reference SQL"),
    h.p.children(
      rule.condition
        ? [
            describe(rule.condition),
            rule.severity,
            rule.autoResolve ?? "Manual triage",
          ].join(" · ")
        : "No pipeline",
    ),
  );
}

export function reviewPanel(h: H<Msg>, m: Model, id: string) {
  const history = versions(m.snapshot.workspace, id);
  const latest = history.at(-1)!;
  const live = history.findLast((v) => v.published);
  const root = latest.rules.find((r) => r.parentId === null)!;
  const action = latest.reviews.at(-1)?.action;
  const decide = (action: "submit" | "changes" | "publish") =>
    M.Save({
      change: {
        kind: "review",
        id,
        version: latest.number,
        action,
        reviewer: m.reviewer,
        note: m.reviewNote,
      },
    });
  const problem = publicationProblem(latest.rules);
  return card(
    h,
    [
      panelHeader(h, {
        title: `Family v${latest.number} · ${stage(latest)}`,
        description: `${root.name} and its subrules publish together. ${live ? "Detection uses v" + live.number + " for enabled rules." : "No version is live."}`,
      }),
      h.section.children(
        h.details.children(
          h.summary.children(`Review all ${latest.rules.length} definitions`),
          latest.rules.map((r) => definition(h, r)),
        ),
        !latest.published &&
          !action &&
          button(h, {
            label: "Submit for review",
            disabled: m.saving,
            onClick: decide("submit"),
          }),
        action === "changes" &&
          h.p.children("Save a revised draft to submit it again."),
        action === "submit" &&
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
                  M.ReviewInput({ reviewer: m.reviewer, reviewNote: e.value }),
                ),
            ),
            problem && h.p.children(problem),
            h.p
              .class("wb-caption")
              .children(
                "Review the definitions and check the results before publishing. The workbench records your decision even if checks are missing or disagree.",
              ),
            h.div.class("iw-actions").children(
              button(h, {
                label: "Request changes",
                disabled:
                  m.saving || !m.reviewer.trim() || !m.reviewNote.trim(),
                onClick: decide("changes"),
              }),
              button(h, {
                label: "Approve and publish",
                variant: "primary",
                disabled: m.saving || !!problem || !m.reviewer.trim(),
                onClick: decide("publish"),
              }),
            ),
          ),
      ),
      ...history.toReversed().map((v) =>
        h.section.children(
          h.strong.children(
            `v${v.number} · ${stage(v)}${v.at === null ? "" : " · " + date(v.at)}`,
          ),
          v.reviews.map((review) =>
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
          ),
          v !== latest &&
            h.div.children(
              h.details.children(
                h.summary.children("Saved definitions"),
                v.rules.map((r) => definition(h, r)),
              ),
              button(h, {
                label: `Compare v${v.number} with v${latest.number}`,
                disabled:
                  m.referenceRun?.revision === m.snapshot.revision &&
                  m.referenceRun.outcome === null,
                onClick: M.RunReferences({ id, baseline: v.number }),
              }),
            ),
        ),
      ),
    ],
    "ir-reference",
  );
}
