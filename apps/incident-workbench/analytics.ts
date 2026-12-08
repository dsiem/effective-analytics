import {
  card,
  chart,
  metric,
  panelHeader,
  title,
  type H,
  type Child,
} from "@dsiem/workbench-ui";
import {
  button,
  icon,
  type IconName,
} from "@dsiem/workbench-ui/workspace-frame";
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
  type Incident,
  type Workspace,
} from "./domain";
import { stage } from "./rule-review";
import { referenceResults } from "./rule-check-view";
import type { Model } from "./model";
import { severityBadge } from "./ui";
import "./analytics.css";

type Days = 7 | 30;
type Actions<M> = {
  period: (days: Days) => M;
  query: string;
  search: (q: string) => M;
  edit: (id: string) => M;
  child: (id: string) => M;
  observe: M;
  toggle: (id: string) => M;
  reviewPanel: (id: string) => View.Content<M>;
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

function state<M>(h: H<M>, path: readonly Rule[]) {
  const paused = path.find((r) => !r.enabled);
  const own = path.at(-1);
  return h.span
    .class("ir-state", !paused && "ir-enabled")
    .attr("title", paused ? "Paused by " + paused.name : undefined)
    .children(!paused ? "Enabled" : own?.enabled ? "Parent paused" : "Paused");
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

function rules<M>(
  h: H<M>,
  w: Workspace,
  tree: ReturnType<typeof families>,
  days: Days,
  start: number,
  actions: Actions<M>,
) {
  const live = liveRules(w);
  const active = live.filter((r) =>
    lineage(live, r.id).every((a) => a.enabled),
  ).length;
  const query = actions.query.trim().toLowerCase();
  const visible = tree
    .ordered(null)
    .filter(
      (rule) =>
        !query ||
        tree
          .path(rule.id)
          .some((r) =>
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
      "Rules",
      "Describe an event, find examples with reference SQL, then check the detection pipeline against those examples.",
      [
        button(h, {
          label: "Check all rules",
          onClick: actions.run(null),
          disabled: actions.referenceRun?.outcome === null,
        }),
        button(h, { label: "Submit telemetry", onClick: actions.observe }),
        button(h, {
          label: h.span
            .class("ir-inline")
            .children(icon(h, "plus"), "New rule"),
          variant: "primary",
          onClick: actions.edit(""),
        }),
      ],
    ),
    referenceResults(h, w, actions.referenceRun),
    card(h, [
      panelHeader(h, {
        title: "Detection rules",
        description:
          active +
          " of " +
          w.rules.length +
          " active · Counts include subrules. Trends show daily incidents in UTC.",
        actions: [
          h.label.class("iw-search").children(
            icon(h, "search"),
            h.input
              .attr("type", "search")
              .attr("aria-label", "Search rules")
              .attr("placeholder", "Search rules and conditions")
              .value(actions.query)
              .on("input", (e) => actions.search(e.value)),
          ),
          periodPicker(h, days, actions),
        ],
      }),
      w.rules.length === 0 &&
        h.p
          .class("ir-empty")
          .children("Create a rule to start matching observations."),
      w.rules.length > 0 &&
        !visible.length &&
        h.p
          .class("ir-empty")
          .children(
            "No matching rules. ",
            button(h, { label: "Clear search", onClick: actions.search("") }),
          ),
      ...visible.map((rule) => {
        const matches = tree.hits(rule.id);
        const path = tree.path(rule.id);
        const parent = path.at(-2);
        const latest = versions(w, rule.id).at(-1)!;
        const running = lineage(live, rule.id);
        return h.a
          .key(rule.id)
          .attr("href", ruleLink(rule.id, days))
          .class("ir-rule")
          .children(
            h.div
              .class("ir-rule-name", parent && "ir-nested")
              .style({
                marginInlineStart:
                  Math.min(4, Math.max(0, path.length - 1)) + "rem",
              })
              .children(
                parent &&
                  h.span.class("ir-parent").children("Under " + parent.name),
                h.strong.children(rule.name),
                h.p.children(rule.description),
                h.p
                  .class("ir-parent")
                  .children(
                    "v" +
                      latest.number +
                      " · " +
                      stage(latest) +
                      " · " +
                      (rule.condition
                        ? "Pipeline"
                        : rule.referenceSql
                          ? "SQL only"
                          : "Description only"),
                  ),
                rule.autoResolve &&
                  h.p
                    .class("ir-auto")
                    .children("Auto-resolves as " + rule.autoResolve),
              ),
            rule.condition ? severityBadge(h, rule.severity) : h.span,
            running.length
              ? state(h, running)
              : h.span.class("ir-state").children("Not live"),
            sparkline(h, daily(matches, start, days)),
            h.span
              .class("ir-count")
              .children(
                matches.length.toLocaleString() +
                  (matches.length === 1 ? " incident" : " incidents"),
              ),
            icon(h, "chevron-right"),
          );
      }),
    ]),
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
  const path = rule ? tree.path(rule.id) : [];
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
      href: ruleLink(r.id, days),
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
  return h.div.class("ir-report").children(
    rule &&
      h.a
        .class("ir-back ir-inline")
        .attr("href", "#rules?days=" + days)
        .children(icon(h, "chevron-left"), "All rules"),
    rule
      ? title(h, rule.name, rule.description, [
          button(h, {
            label: "Add subrule",
            onClick: actions.child(rule.id),
          }),
          ...(running.length
            ? [
                button(h, {
                  label: rule.enabled ? "Pause rule" : "Enable rule",
                  onClick: actions.toggle(rule.id),
                }),
              ]
            : []),
          button(h, {
            label: "Edit rule",
            variant: "primary",
            onClick: actions.edit(rule.id),
          }),
        ])
      : title(
          h,
          "Incident overview",
          "Reports opened " +
            range +
            ", grouped by their current triage state.",
          [picker],
        ),
    rule &&
      card(
        h,
        [
          panelHeader(h, {
            title: "Reference SQL",
            description: rule.referenceSql
              ? "Search retained observations and compare any configured pipeline."
              : "Edit this rule to add a query.",
            actions: rule.referenceSql
              ? [
                  button(h, {
                    label: "Find instances",
                    onClick: actions.run(rule.id),
                    disabled: actions.referenceRun?.outcome === null,
                  }),
                ]
              : [],
          }),
          rule.referenceSql && h.pre.children(rule.referenceSql),
          h.p.children(
            h.strong.children("Pipeline · "),
            rule.condition
              ? describe(rule.condition)
              : "No pipeline configured",
          ),
        ],
        "ir-reference",
      ),
    rule && actions.reviewPanel(rule.id),
    rule && referenceResults(h, w, actions.referenceRun),
    rule &&
      path.length > 1 &&
      rule.condition !== null &&
      context(h, path, days),
    rule &&
      h.div
        .class("ir-context")
        .children(
          running.length ? state(h, running) : h.span.children("Not live"),
          rule.condition !== null && severityBadge(h, rule.severity),
          rule.condition !== null && h.span.children("Default severity"),
          rule.condition !== null &&
            h.span.children(
              rule.autoResolve
                ? "Auto-resolves as " + rule.autoResolve
                : "Manual triage",
            ),
          picker,
        ),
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
