import {
  card,
  panelHeader,
  title,
  type H,
  type Child,
} from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { Record } from "effect";
import {
  describe,
  liveRules,
  ruleHistory,
  familyVersions,
  contextMinutes,
  lineage,
  type Rule,
  type FamilyVersion,
} from "./domain";
import { handoff, currentFingerprint, pipelinePanel } from "./rule-pipeline";
import { stage, reviewPanel } from "./rule-review";
import { referenceResults } from "./rule-check-view";
import { M, type Model, type Msg, type Filters } from "./model";
import { newObservation } from "./editor-drafts";
import { ruleDiscussion } from "./discussion-view";
import {
  currentRun,
  ruleLink,
  ruleSections,
  type RuleSection,
} from "./rule-workspace";
import { daily, ruleTree, reportData, reportingDays } from "./reporting";
import { incidentReport, periodPicker } from "./incident-report";
import { searchField, statusFilters, emptyResults, severityBadge } from "./ui";
import "./analytics.css";

function context<M>(h: H<M>, path: readonly Rule[], filters: Filters) {
  return h.div
    .class("ir-chain")
    .children(
      h.p.children(
        `All conditions must match on the same device. Each additional signal must fall within ${contextMinutes} minutes before or after the root event.`,
      ),
      h.ol.children(
        path.map((r, i) =>
          h.li.children(
            i === path.length - 1
              ? h.strong.children(r.name)
              : h.a
                  .attr("href", ruleLink(filters, { id: r.id }))
                  .children(r.name),
            " · " + (r.condition ? describe(r.condition) : r.description),
            r.condition !== null && !r.enabled && " · Paused",
          ),
        ),
      ),
    );
}

function sparkline<M>(h: H<M>, points: ReturnType<typeof daily>) {
  const high = Math.max(1, ...points.map((p) => p.value));
  const path = points
    .map(
      ({ value }, i) =>
        (i * 100) / (points.length - 1) + "," + (26 - (value * 23) / high),
    )
    .join(" ");
  return h.svg
    .class("ir-spark")
    .attrs({ viewBox: "0 0 100 30", "aria-hidden": "true" })
    .children(
      h.polyline.attrs({
        points: path,
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linejoin": "round",
      }),
    );
}

function actionLink<M>(h: H<M>, label: string, href: string, primary = false) {
  return h.a
    .class(
      "wb-btn",
      "wb-btn-default",
      primary ? "wb-btn-primary" : "wb-btn-outline",
    )
    .attr("href", href)
    .children(label);
}

const lifecycleLabels = [
  "Definition",
  "Implementation",
  "Snapshot verification",
];

function lifecycle<M>(
  h: H<M>,
  latest: FamilyVersion,
  delivery: ReturnType<typeof handoff>,
) {
  const { published, target, current, pending } = delivery;
  const state =
    latest.reviews.at(-1)?.action === "submit" ? "In review" : stage(latest);
  const fields = [
    [
      `${state} v${latest.number}`,
      !latest.published && published ? `Published v${published}` : "",
    ],
    [delivery.label, pending && current ? `v${target} pending` : ""],
    delivery.verification ?? [
      target ? `Unknown for v${target}` : "No published query",
      current?.release?.evidence
        ? `Evidence supplied for v${current.version}`
        : "",
    ],
  ];
  return fields.map(([value, detail], i) =>
    h.div
      .class("ir-lifecycle-field")
      .children(
        h.span.class("ir-lifecycle-label").children(lifecycleLabels[i]),
        h.span.children(value),
        detail && h.span.class("ir-lifecycle-note").children(detail),
      ),
  );
}

export function rules(h: H<Msg>, m: Model) {
  const w = m.snapshot.workspace;
  const { filters } = m;
  const days = reportingDays(filters.days);
  const { tree, hits, start } = reportData(w, days, m.now);
  const run = currentRun(m);
  const fingerprint = currentFingerprint(m);
  const search = (q: string) => M.Filter({ filters: { ...filters, q } });
  const filterScope = (scope: string) =>
    M.Filter({ filters: { ...filters, scope } });
  const live = liveRules(w);
  const rows = tree.families.flatMap(({ root, members }) => {
    const history = familyVersions(
      w,
      root.id,
      members.map(({ rule }) => rule),
    );
    const { latest } = history;
    return members.map(({ rule, path }) => {
      const running = lineage(live, rule.id);
      return {
        rule,
        path,
        latest,
        delivery: handoff(w, rule.id, history.versions, fingerprint),
        running,
        paused: running.some((r) => !r.enabled),
        review: latest.reviews.at(-1)?.action === "submit",
      };
    });
  });
  const all = { key: "all", label: "All rules", items: rows };
  const scopes = [
    all,
    {
      key: "draft",
      label: "Drafts",
      items: rows.filter((r) => !r.latest.published && !r.review),
    },
    { key: "review", label: "In review", items: rows.filter((r) => r.review) },
    {
      key: "engineering",
      label: "Awaiting report",
      items: rows.filter((r) => r.delivery.pending),
    },
    {
      key: "paused",
      label: "Demo paused",
      items: rows.filter((r) => r.paused),
    },
  ];
  const selected = scopes.find((s) => s.key === filters.scope) ?? all;
  const query = (filters.q ?? "").trim().toLowerCase();
  const visible = selected.items.filter(
    ({ path }) =>
      !query ||
      path.some((r) =>
        [
          r.name,
          r.description,
          r.condition && describe(r.condition),
          r.severity,
          r.autoResolve,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
      ),
  );
  return h.div.children(
    title(
      h,
      "Detection rules",
      rows.length + " rules across " + tree.families.length + " families",
      [
        button(h, {
          label: "Submit telemetry",
          onClick: M.Open({ modal: newObservation() }),
        }),
        button(h, {
          label: "Check all rules",
          onClick: M.RunReferences({ id: null, baseline: null }),
          disabled: run?.outcome === null,
        }),
        actionLink(h, "New rule", ruleLink(filters, { view: "edit" }), true),
      ],
    ),
    run && button(h, { label: "Close checks", onClick: M.CloseChecks() }),
    referenceResults(h, w, run, filters),
    statusFilters(
      h,
      "Rule status",
      scopes.map((scope) => ({
        label: scope.label,
        count: scope.items.length,
        selected: scope === selected,
        onClick: filterScope(scope.key),
      })),
    ),
    card(h, [
      h.div.class("ir-tools").children(
        searchField(h, {
          label: "Search rules",
          placeholder: "Search rules and conditions",
          value: filters.q ?? "",
          onInput: search,
        }),
        periodPicker(h, filters),
      ),
      h.div
        .class("ir-rule ir-columns")
        .attr("aria-hidden", "true")
        .children(
          [
            "Rule",
            "Severity",
            ...lifecycleLabels,
            "Daily trend",
            "Incidents",
            "",
          ].map((label) => h.span.children(label)),
        ),
      !visible.length &&
        (rows.length
          ? emptyResults(
              h,
              "No matching rules",
              query
                ? button(h, {
                    label: "Clear search",
                    onClick: search(""),
                  })
                : button(h, {
                    label: "Show all rules",
                    onClick: filterScope("all"),
                  }),
            )
          : emptyResults(
              h,
              "No rules yet",
              "Select New rule to describe an event.",
            )),
      ...visible.map(({ rule, path, latest, delivery, running, review }) => {
        const matches = hits(rule.id);
        const parent = path.at(-2);
        const deployed = running.at(-1);
        return h.a
          .key(rule.id)
          .attr(
            "href",
            ruleLink(filters, {
              id: rule.id,
              ...(selected.key === "engineering"
                ? { view: "pipeline" }
                : review
                  ? { view: "review" }
                  : {}),
            }),
          )
          .class("ir-rule")
          .children(
            h.div
              .class("ir-rule-name", parent && "ir-nested")
              .style({
                marginInlineStart: Math.min(4, path.length - 1) + "rem",
              })
              .children(
                parent &&
                  h.span.class("ir-parent").children("Under " + parent.name),
                h.strong.children(rule.name),
                h.p.attr("title", rule.description).children(rule.description),
                !latest.published &&
                  deployed?.condition &&
                  h.p
                    .class("ir-parent")
                    .children(
                      "Published demo · " + describe(deployed.condition),
                    ),
                running.some((r) => !r.enabled) &&
                  h.p.class("ir-parent").children("Demo paused"),
              ),
            severityBadge(h, rule.severity),
            ...lifecycle(h, latest, delivery),
            sparkline(h, daily(matches, start, days)),
            h.span
              .class("ir-count")
              .attr("aria-label", matches.length + " incidents")
              .children(matches.length.toLocaleString()),
            icon(h, "chevron-right"),
          );
      }),
      h.p
        .class("ir-foot")
        .children(
          "Engineers report deployments. Snapshot verification shows the latest imported check for each rule. Open Pipeline for its scope and history. Incident counts include subrules. Daily trends use UTC.",
        ),
    ]),
  );
}

function definition(
  h: H<Msg>,
  m: Model,
  rule: Rule,
  family: FamilyVersion,
  delivery: ReturnType<typeof handoff>,
) {
  const w = m.snapshot.workspace;
  const { filters } = m;
  const run = currentRun(m);
  const path = lineage(w.rules, rule.id);

  const section = (n: string, label: string, content: Child<Msg>) =>
    h.section
      .class("ir-step")
      .children(h.h2.children(h.span.children(n), label), content);
  return h.div.class("ir-definition-layout").children(
    h.div.children(
      card(h, [
        section("1", "Event", h.p.class("ir-prose").children(rule.description)),
        section(
          "2",
          "Reference SQL",
          rule.referenceSql
            ? h.div.children(
                h.pre.children(rule.referenceSql),
                button(h, {
                  label: "Find instances",
                  onClick: M.RunReferences({ id: rule.id, baseline: null }),
                  disabled: run?.outcome === null,
                }),
              )
            : h.p.children(
                "Add a query to find examples in retained observations.",
              ),
        ),
        section(
          "3",
          "Pipeline implementation",
          h.div.children(
            h.p.children(
              delivery.current?.release
                ? `Engineering reported v${delivery.current.version} in ${delivery.current.release.pipeline} · ${delivery.current.release.revision}.`
                : "No external implementation has been reported.",
              delivery.pending
                ? ` Published v${delivery.target} is ready for engineering.`
                : !delivery.target
                  ? " Publish a version with SQL to hand it to engineering."
                  : "",
            ),
            actionLink(
              h,
              "View pipeline",
              ruleLink(filters, { id: rule.id, view: "pipeline" }),
            ),
          ),
        ),
      ]),
      referenceResults(h, w, run, filters),
    ),
    h.aside.class("ir-family").children(
      card(h, [
        panelHeader(h, { title: "Incident policy" }),
        h.div
          .class("ir-foot ir-policy")
          .children(
            severityBadge(h, rule.severity),
            rule.autoResolve
              ? h.span.children("Auto-resolves as " + rule.autoResolve)
              : "Manual triage",
          ),
      ]),
      rule.condition &&
        card(h, [
          panelHeader(h, {
            title: "Local demo",
            description:
              "The built-in demo uses a fixed matcher for submitted telemetry.",
          }),
          h.div
            .class("ir-foot")
            .children(
              describe(rule.condition),
              path.length > 1 && context(h, path, filters),
            ),
        ]),
      card(h, [
        panelHeader(h, {
          title: "Rule family",
          description: "These rules are reviewed and published together.",
        }),
        ...ruleTree(family.rules)
          .families.flatMap(({ members }) => members)
          .map(({ rule: r, path }) =>
            h.a
              .attr("href", ruleLink(filters, { id: r.id }))
              .attr("aria-current", r.id === rule.id ? "page" : undefined)
              .style({
                paddingInlineStart: 1.2 + Math.min(4, path.length - 1) + "rem",
              })
              .children(r.name, icon(h, "chevron-right")),
          ),
        h.div
          .class("ir-foot")
          .children(
            actionLink(
              h,
              "Add subrule",
              ruleLink(filters, { view: "edit", parent: rule.id }),
            ),
          ),
      ]),
    ),
  );
}

export function rulePage(h: H<Msg>, m: Model, id: string) {
  const w = m.snapshot.workspace;
  const { filters } = m;
  const rule = w.rules.find((r) => r.id === id);
  const history = ruleHistory(w, id);
  if (!rule || !history)
    return h.p.children(
      "Rule unavailable. ",
      h.a.attr("href", ruleLink(filters)).children("View rules"),
    );
  const running = lineage(liveRules(w), id);
  const { latest } = history;
  const delivery = handoff(w, id, history.versions, currentFingerprint(m));
  const sections = Record.keys(ruleSections);
  const section = sections.find((key) => key === filters.view) ?? "definition";
  const panel = (key: RuleSection) => {
    switch (key) {
      case "definition":
        return definition(h, m, rule, latest, delivery);
      case "review":
        return reviewPanel(h, m, id);
      case "pipeline":
        return pipelinePanel(h, m, id);
      case "discussion":
        return ruleDiscussion(h, m, id);
      case "incidents":
        return incidentReport(h, m, rule);
    }
  };

  const demo = running.length
    ? `Local demo v${delivery.published} · ${running.every((r) => r.enabled) ? "Enabled" : "Paused"}`
    : "No local demo matcher";
  return h.div.class("ir-report").children(
    h.a
      .class("ir-back ir-inline")
      .attr("href", ruleLink(filters))
      .children(icon(h, "chevron-left"), "All rules"),
    title(h, rule.name, demo, [
      ...(running.length
        ? [
            button(h, {
              label: rule.enabled ? "Pause demo" : "Enable demo",
              onClick: M.Save({ change: { kind: "toggleRule", id } }),
            }),
          ]
        : []),
      actionLink(h, "Edit rule", ruleLink(filters, { id, view: "edit" }), true),
    ]),
    h.section
      .class("ir-lifecycle")
      .attr("aria-label", "Rule lifecycle")
      .children(lifecycle(h, latest, delivery)),
    h.nav
      .class("ir-tabs")
      .attr("aria-label", "Rule views")
      .children(
        sections.map((key) =>
          h.a
            .attr("href", ruleLink(filters, { id, view: key }))
            .attr("aria-current", section === key ? "page" : undefined)
            .children(ruleSections[key]),
        ),
      ),
    panel(section),
  );
}
