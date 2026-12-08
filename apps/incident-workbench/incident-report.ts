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
import {
  resolutions,
  severities,
  statuses,
  type Incident,
  type Rule,
} from "./domain";
import { M, type Model, type Msg, type Filters } from "./model";
import { ruleLink } from "./rule-workspace";
import { daily, reportDate, reportData, reportingDays } from "./reporting";
import { buttonLink } from "./ui";

export function periodPicker(h: H<Msg>, filters: Filters) {
  const days = reportingDays(filters.days);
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
          .on("click", M.Filter({ filters: { ...filters, days: String(n) } }))
          .children(n + " days"),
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
      : h.ul.class("ir-ranks").children(
          entries.map((e) =>
            h.li.children(
              h.a
                .class("iw-row-link")
                .attr("href", e.href)
                .children(
                  h.span.children(e.label),
                  h.strong
                    .class("iw-line")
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

export function incidentReport(h: H<Msg>, m: Model, rule?: Rule) {
  const { now, filters } = m;
  const days = reportingDays(filters.days);
  const { start, recent, tree, hits } = reportData(
    m.snapshot.workspace,
    days,
    now,
  );
  const rows = rule ? hits(rule.id) : recent;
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
      count: hits(r.id).length,
      href: ruleLink(filters, { id: r.id, view: "incidents" }),
    }))
    .sort((a, b) => b.count - a.count);
  const stat = (options: {
    label: string;
    value: number;
    detail: string;
    symbol: IconName;
    href: string;
    tone?: "new" | "critical" | "resolved";
  }) =>
    h.a
      .class("iw-row-link")
      .attrs({ href: options.href, "data-tone": options.tone })
      .children(
        metric(h, {
          label: options.label,
          value: options.value.toLocaleString(),
          detail: options.detail,
          icon: icon(h, options.symbol),
        }),
      );
  const range =
    reportDate.format(start) + " – " + reportDate.format(now) + " UTC";
  const picker = periodPicker(h, filters);
  const view = buttonLink(h, {
    label: h.span
      .class("iw-line")
      .children("View incidents", icon(h, "chevron-right")),
    href: inbox(),
    variant: "primary",
  });
  const outcomes = counts(rows, "resolution", inbox, [
    "",
    ...resolutions,
  ]).filter((entry) => entry.count > 0);
  const status = ranking(
    h,
    "Current status",
    counts(rows, "status", inbox, statuses),
  );
  return [
    !rule && title(h, "Incident overview", range, [picker, view]),
    rule &&
      h.div
        .class("ir-context")
        .children("Incidents across all rule versions", picker, view),
    h.div.class("ir-totals").children(
      stat({
        label: "Total incidents",
        value: rows.length,
        detail: (rows.length - resolved).toLocaleString() + " currently open",
        symbol: "activity",
        href: inbox(),
      }),
      stat({
        label: "New",
        value: openNew.length,
        detail: openNew.filter((r) => !r.owner).length + " unassigned",
        symbol: "layers",
        href: inbox({ status: "New" }),
        tone: "new",
      }),
      stat({
        label: "Critical",
        value: critical.length,
        detail:
          critical.filter((r) => r.status !== "Resolved").length +
          " unresolved",
        symbol: "arrow-up",
        href: inbox({ severity: "Critical" }),
        tone: "critical",
      }),
      stat({
        label: "Resolved",
        value: resolved,
        detail: rows.length
          ? Math.round((100 * resolved) / rows.length) + "% of incidents"
          : "No incidents",
        symbol: "check",
        href: inbox({ status: "Resolved" }),
        tone: "resolved",
      }),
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
          }),
          chart(h, {
            title: "Daily incidents",
            kind: "bar",
            data: daily(rows, start, days),
            width: 620,
          }),
          !rule &&
            h.div.class("ir-sources").children(
              h.span.children(
                (rows.length - human).toLocaleString() + " from rules",
              ),
              h.a
                .class("iw-text-link iw-line")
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
                .class("iw-text-link iw-line")
                .attr("href", ruleLink({ days: String(days) }))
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
  ];
}
