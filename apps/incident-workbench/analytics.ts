import {
  card,
  chart,
  metric,
  panelHeader,
  title,
  type H,
  type Child,
} from "@dsiem/workbench-ui";
import { icon, type IconName } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { View } from "effect/ui";
import {
  describe,
  liveRules,
  versions,
  contextMinutes,
  lineage,
  resolutions,
  type Rule,
  severities,
  statuses,
  type FamilyVersion,
  type Incident,
  type Workspace,
} from "./domain";
import { handoff } from "./rule-pipeline";
import { stage } from "./rule-review";
import { referenceResults } from "./rule-check-view";
import type { Model } from "./model";
import { searchField, statusFilters, emptyResults, severityBadge } from "./ui";
import "./analytics.css";

type Days = 7 | 30;
type Actions<M> = {
  period: (days: Days) => M;
  query: string;
  search: (q: string) => M;
  section: string;
  scope: string;
  filterScope: (key: string) => M;
  observe: M;
  toggle: (id: string) => M;
  fingerprint: string | undefined;
  pipelinePanel: (id: string) => View.Content<M>;
  discussionPanel: (id: string) => View.Content<M>;
  reviewPanel: (id: string) => View.Content<M>;
  dismissResults: M;
  run: (id: string | null) => M;
  referenceRun: Model["referenceRun"];
};

const day = 86_400_000;
const date = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function periodStart(days: Days, now: number) {
  return (Math.floor(now / day) - days + 1) * day;
}

function daily(rows: readonly Incident[], start: number, days: Days) {
  const points = Array.from({ length: days }, (_, i) => ({
    label: date.format(start + i * day),
    value: 0,
  }));
  for (const row of rows) {
    const point = points[Math.floor((row.created - start) / day)];
    if (point) point.value++;
  }
  return points;
}

const ruleLink = (id: string, days: Days) =>
  "#rule/" + encodeURIComponent(id) + "?days=" + days;

function periodPicker<M>(h: H<M>, days: Days, actions: Actions<M>) {
  return h.div
    .class("wb-segments")
    .attrs({ role: "group", "aria-label": "Reporting period" })
    .children(
      ([7, 30] as const).map((n) =>
        h.button
          .class("wb-segment")
          .attrs({
            type: "button",
            "aria-pressed": n === days ? "true" : "false",
          })
          .on("click", actions.period(n))
          .children(n + " days"),
      ),
    );
}

// A ticket belongs to its most specific rule. Roll it up once to each ancestor.
function families(rules: readonly Rule[], rows: readonly Incident[]) {
  const paths = new Map(rules.map((r) => [r.id, lineage(rules, r.id)]));
  const matches = new Map<string, Incident[]>();
  for (const row of rows) {
    if (!row.ruleId) continue;
    for (const rule of paths.get(row.ruleId) ?? []) {
      const bucket = matches.get(rule.id);
      if (bucket) bucket.push(row);
      else matches.set(rule.id, [row]);
    }
  }
  const children = Map.groupBy(rules, (r) => r.parentId);
  const branch = (id: string | null) => children.get(id) ?? [];
  const path = (id: string) => paths.get(id) ?? [];
  const hits = (id: string) => matches.get(id) ?? [];
  const ordered = (id: string | null): Rule[] =>
    branch(id).flatMap((rule) => [rule, ...ordered(rule.id)]);
  return { branch, path, hits, ordered };
}

function context<M>(h: H<M>, path: readonly Rule[], days: Days) {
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
              : h.a.attr("href", ruleLink(r.id, days)).children(r.name),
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

function rules<M>(
  h: H<M>,
  w: Workspace,
  tree: ReturnType<typeof families>,
  days: Days,
  start: number,
  actions: Actions<M>,
) {
  const live = liveRules(w);
  const histories = new Map(
    tree.branch(null).map((root) => [root.id, versions(w, root.id)]),
  );
  const rows = tree.ordered(null).map((rule) => {
    const path = tree.path(rule.id);
    const history = histories.get(path[0]!.id)!;
    const latest = history.at(-1)!;
    const running = lineage(live, rule.id);
    const paused = running.some((r) => !r.enabled);
    return {
      rule,
      path,
      latest,
      delivery: handoff(w, rule.id, history, actions.fingerprint),
      running,
      paused,

      review: latest.reviews.at(-1)?.action === "submit",
    };
  });
  const scopes = [
    { key: "all", label: "All rules", items: rows },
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
  const selected = scopes.find((s) => s.key === actions.scope) ?? scopes[0]!;
  const query = actions.query.trim().toLowerCase();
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
      rows.length + " rules across " + histories.size + " families",
      [
        button(h, { label: "Submit telemetry", onClick: actions.observe }),
        button(h, {
          label: "Check all rules",
          onClick: actions.run(null),
          disabled: actions.referenceRun?.outcome === null,
        }),
        actionLink(h, "New rule", "#rules?view=edit&days=" + days, true),
      ],
    ),
    actions.referenceRun &&
      button(h, { label: "Close checks", onClick: actions.dismissResults }),
    referenceResults(h, w, actions.referenceRun),
    statusFilters(
      h,
      "Rule status",
      scopes.map((scope) => ({
        label: scope.label,
        count: scope.items.length,
        selected: scope === selected,
        onClick: actions.filterScope(scope.key),
      })),
    ),
    card(h, [
      h.div.class("ir-tools").children(
        searchField(h, {
          label: "Search rules",
          placeholder: "Search rules and conditions",
          value: actions.query,
          onInput: actions.search,
        }),
        periodPicker(h, days, actions),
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
                    onClick: actions.search(""),
                  })
                : button(h, {
                    label: "Show all rules",
                    onClick: actions.filterScope("all"),
                  }),
            )
          : emptyResults(
              h,
              "No rules yet",
              "Select New rule to describe an event.",
            )),
      ...visible.map(({ rule, path, latest, delivery, running, review }) => {
        const matches = tree.hits(rule.id);
        const parent = path.at(-2);
        const deployed = running.at(-1);
        return h.a
          .key(rule.id)
          .attr(
            "href",
            ruleLink(rule.id, days) +
              (selected.key === "engineering"
                ? "&view=pipeline"
                : review
                  ? "&view=review"
                  : ""),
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

function definition<M>(
  h: H<M>,
  w: Workspace,
  rule: Rule,
  days: Days,
  actions: Actions<M>,
) {
  const path = lineage(w.rules, rule.id);

  const history = versions(w, rule.id);
  const family = history.at(-1)!;
  const delivery = handoff(w, rule.id, history);
  const section = (n: string, label: string, content: Child<M>) =>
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
                  onClick: actions.run(rule.id),
                  disabled: actions.referenceRun?.outcome === null,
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
              ruleLink(rule.id, days) + "&view=pipeline",
            ),
          ),
        ),
      ]),
      referenceResults(h, w, actions.referenceRun),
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
              path.length > 1 && context(h, path, days),
            ),
        ]),
      card(h, [
        panelHeader(h, {
          title: "Rule family",
          description: "These rules are reviewed and published together.",
        }),
        ...families(family.rules, [])
          .ordered(null)
          .map((r) =>
            h.a
              .attr("href", ruleLink(r.id, days))
              .attr("aria-current", r.id === rule.id ? "page" : undefined)
              .style({
                paddingInlineStart:
                  1.2 + Math.min(4, lineage(w.rules, r.id).length - 1) + "rem",
              })
              .children(r.name, icon(h, "chevron-right")),
          ),
        h.div
          .class("ir-foot")
          .children(
            actionLink(
              h,
              "Add subrule",
              "#rules?view=edit&parent=" + rule.id + "&days=" + days,
            ),
          ),
      ]),
    ),
  );
}

type Rank = { label: string; count: number; href: string };
function ranking<M>(
  h: H<M>,
  heading: string,
  entries: Rank[],
  actions: Child<M>[] = [],
  description = "",
) {
  const high = entries.reduce((max, e) => Math.max(max, e.count), 1);
  return card(h, [
    panelHeader(h, { title: heading, actions, description }),
    entries.length === 0
      ? h.p.class("ir-empty").children("No matches in this period.")
      : h.ul
          .class("ir-ranks")
          .children(
            entries.map((e) =>
              h.li.children(
                h.a
                  .attr("href", e.href)
                  .children(
                    h.span.children(e.label),
                    h.strong
                      .class("ir-inline")
                      .children(
                        e.count.toLocaleString(),
                        icon(h, "chevron-right"),
                      ),
                    h.span
                      .class("ir-track")
                      .children(
                        h.span.style({ width: (100 * e.count) / high + "%" }),
                      ),
                  ),
              ),
            ),
          ),
  ]);
}

function counts(
  rows: readonly Incident[],
  field: "device" | "version" | "severity" | "status" | "resolution",
  link: (filter: Record<string, string>) => string,
  order?: readonly string[],
): Rank[] {
  const groups = Map.groupBy(rows, (row) => row[field] ?? "");
  const labels =
    order ??
    [...groups.keys()].sort(
      (a, b) =>
        (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) ||
        a.localeCompare(b),
    );
  return labels.map((label) => ({
    label: label || (field === "resolution" ? "Unresolved" : "Not recorded"),
    count: groups.get(label)?.length ?? 0,
    href: link({ [field]: label }),
  }));
}

export function analytics<M>(
  h: H<M>,
  w: Workspace,
  page: "dashboard" | "rules" | "rule",
  ruleId: string,
  days: Days,
  now: number,
  actions: Actions<M>,
): View.Content<M> {
  const start = periodStart(days, now);
  const recent = w.incidents.filter(
    (row) => row.created >= start && row.created <= now,
  );
  const tree = families(w.rules, recent);
  if (page === "rules")
    return h.div
      .class("ir-report")
      .children(rules(h, w, tree, days, start, actions));
  const rule =
    page === "rule" ? w.rules.find((r) => r.id === ruleId) : undefined;
  if (page === "rule" && !rule)
    return h.p.children(
      "Rule unavailable. ",
      h.a.attr("href", "#rules?days=" + days).children("View rules"),
    );
  const running = rule ? lineage(liveRules(w), rule.id) : [];
  const rows = rule ? tree.hits(rule.id) : recent;
  const inbox = (filter: Record<string, string> = {}) => {
    const query = new URLSearchParams({ days: String(days), ...filter });
    if (rule) query.set("rule", rule.id);
    return "#inbox?" + query;
  };
  const openNew = rows.filter((row) => row.status === "New");
  const critical = rows.filter((row) => row.severity === "Critical");
  const resolved = rows.filter((row) => row.status === "Resolved").length;
  const human = rows.filter((row) => row.ruleId === null).length;
  const children = tree
    .branch(rule?.id ?? null)
    .map((r) => ({
      label: r.name,
      count: tree.hits(r.id).length,
      href: ruleLink(r.id, days) + "&view=incidents",
    }))
    .sort((a, b) => b.count - a.count);
  const stat = (
    label: string,
    value: number,
    detail: string,
    symbol: IconName,
    href: string,
  ) =>
    h.a.attr("href", href).children(
      metric(h, {
        label,
        value: value.toLocaleString(),
        detail,
        icon: icon(h, symbol),
      }),
    );
  const range = date.format(start) + " – " + date.format(now) + " UTC";
  const picker = periodPicker(h, days, actions);
  const view = h.a
    .class("wb-btn wb-btn-outline wb-btn-default")
    .attr("href", inbox())
    .children("View incidents", icon(h, "chevron-right"));
  const outcomes = counts(rows, "resolution", inbox, [
    "",
    ...resolutions,
  ]).filter((entry) => entry.count > 0);
  const status = ranking(
    h,
    "Current status",
    counts(rows, "status", inbox, statuses),
  );
  const section = ["review", "pipeline", "incidents", "discussion"].includes(
    actions.section,
  )
    ? actions.section
    : "definition";
  function header(rule: Rule) {
    const history = versions(w, rule.id);
    const latest = history.at(-1)!;
    const delivery = handoff(w, rule.id, history, actions.fingerprint);
    const demo = running.length
      ? `Local demo v${delivery.published} · ${running.every((r) => r.enabled) ? "Enabled" : "Paused"}`
      : "No local demo matcher";
    return h.div.children(
      h.a
        .class("ir-back ir-inline")
        .attr("href", "#rules?days=" + days)
        .children(icon(h, "chevron-left"), "All rules"),
      title(h, rule.name, demo, [
        ...(running.length
          ? [
              button(h, {
                label: rule.enabled ? "Pause demo" : "Enable demo",
                onClick: actions.toggle(rule.id),
              }),
            ]
          : []),
        actionLink(
          h,
          "Edit rule",
          ruleLink(rule.id, days) + "&view=edit",
          true,
        ),
      ]),
      h.section
        .class("ir-lifecycle")
        .attr("aria-label", "Rule lifecycle")
        .children(lifecycle(h, latest, delivery)),
      h.nav
        .class("ir-tabs")
        .attr("aria-label", "Rule views")
        .children(
          [
            ["definition", "Definition"],
            ["review", "Review"],
            ["pipeline", "Pipeline"],
            ["incidents", "Incidents"],
            ["discussion", "Discussion"],
          ].map(([key, label]) =>
            h.a
              .attr("href", ruleLink(rule.id, days) + "&view=" + key)
              .attr("aria-current", section === key ? "page" : undefined)
              .children(label),
          ),
        ),
    );
  }
  if (rule && section !== "incidents")
    return h.div
      .class("ir-report")
      .children(
        header(rule),
        section === "review"
          ? actions.reviewPanel(rule.id)
          : section === "pipeline"
            ? actions.pipelinePanel(rule.id)
            : section === "discussion"
              ? actions.discussionPanel(rule.id)
              : definition(h, w, rule, days, actions),
      );
  return h.div.class("ir-report").children(
    rule
      ? header(rule)
      : title(h, "Incident overview", "Reports opened " + range, [picker]),
    rule &&
      h.div
        .class("ir-context")
        .children("Historical incidents across all versions", picker),
    h.div
      .class("ir-totals")
      .children(
        stat("Total incidents", rows.length, range, "activity", inbox()),
        stat(
          "New",
          openNew.length,
          openNew.filter((r) => !r.owner).length + " unassigned",
          "layers",
          inbox({ status: "New" }),
        ),
        stat(
          "Critical",
          critical.length,
          critical.filter((r) => r.status !== "Resolved").length +
            " unresolved",
          "arrow-up",
          inbox({ severity: "Critical" }),
        ),
        stat(
          "Resolved",
          resolved,
          rows.length
            ? Math.round((100 * resolved) / rows.length) + "% of incidents"
            : "No incidents",
          "check",
          inbox({ status: "Resolved" }),
        ),
      ),
    h.div.class("ir-grid ir-primary").children(
      card(
        h,
        [
          panelHeader(h, {
            title: "Incident volume",
            description:
              rule && children.length
                ? "Daily incidents including subrules, in UTC"
                : "Incidents opened per day in UTC",
            actions: [view],
          }),
          chart(h, {
            title: "Daily incidents",
            kind: "bar",
            data: daily(rows, start, days),
          }),
          !rule &&
            h.div
              .class("ir-sources")
              .children(
                h.span.children(
                  (rows.length - human).toLocaleString() + " from rules",
                ),
                h.a
                  .attr("href", inbox({ rule: "manual" }))
                  .children(
                    human.toLocaleString() + " reported by people",
                    icon(h, "chevron-right"),
                  ),
              ),
        ],
        "ir-volume",
      ),
      rule
        ? ranking(h, "Resolutions", outcomes)
        : ranking(
            h,
            "Top rules",
            children.filter((r) => r.count > 0).slice(0, 5),
            [
              h.a
                .attr("href", "#rules?days=" + days)
                .children("All rules", icon(h, "chevron-right")),
            ],
            "Parent totals include all subrules.",
          ),
    ),
    h.div.class("ir-grid", !rule && "ir-three").children(
      !rule && ranking(h, "Resolutions", outcomes),
      status,
      rule && children.length
        ? ranking(
            h,
            "Subrule matches",
            [
              ...children,
              {
                label: "This rule only",
                count: rows.filter((row) => row.ruleId === rule.id).length,
                href: inbox({ exactRule: rule.id }),
              },
            ],
            [],
            "Each incident counts once, under its matching branch.",
          )
        : ranking(
            h,
            "Current severity",
            counts(rows, "severity", inbox, severities),
          ),
    ),
    h.div
      .class("ir-grid")
      .children(
        ranking(
          h,
          rule ? "Incidents by device" : "Top devices",
          counts(rows, "device", inbox).slice(0, rule ? undefined : 5),
        ),
        ranking(
          h,
          rule ? "Incidents by software version" : "Top software versions",
          counts(rows, "version", inbox).slice(0, rule ? undefined : 5),
        ),
      ),
  );
}
