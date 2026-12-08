import { searchTerms } from "./search";
import { title, type H } from "@dsiem/workbench-ui";
import { button, icon } from "@dsiem/workbench-ui/workspace-frame";
import { filterToggle, viewBar } from "./views";
import { periodStart } from "./analytics";
import {
  statuses,
  severities,
  owners,
  resolutions,
  lineage,
  type Incident,
} from "./domain";
import { M, type Model, type Msg } from "./model";
import { newReport, openTickets } from "./tickets";
import { age, date, options, ownerBadge, select, severityBadge } from "./ui";

const inStatus = (i: Incident, status: string | undefined) =>
  !status ||
  (status === "Open" ? i.status !== "Resolved" : i.status === status);
const source = (i: Incident) => i.ruleId ?? "manual";
export function inbox(h: H<Msg>, m: Model) {
  const { filters: f, selected, now } = m;
  const { incidents, rules } = m.snapshot.workspace;
  const paths = new Map(rules.map((r) => [r.id, lineage(rules, r.id)]));
  const names = new Map(
    rules.map((r) => [
      r.id,
      paths
        .get(r.id)
        ?.map((parent) => parent.name)
        .join(" › ") ?? r.name,
    ]),
  );
  const rule = (i: Incident) => names.get(source(i)) ?? "Human report";
  const start =
    f.days === "7" || f.days === "30"
      ? periodStart(f.days === "7" ? 7 : 30, now)
      : 0;
  const search = searchTerms(f.q ?? "", [
    "status",
    "owner",
    "severity",
    "device",
    "version",
    "source",
    "resolution",
  ]);
  const base = incidents.filter((i) => {
    if (
      i.created < start ||
      (f.rule &&
        source(i) !== f.rule &&
        !paths.get(source(i))?.some((r) => r.id === f.rule)) ||
      (f.exactRule && source(i) !== f.exactRule) ||
      (f.resolution !== undefined && (i.resolution ?? "") !== f.resolution) ||
      (f.severity && i.severity !== f.severity) ||
      (f.owner !== undefined && i.owner !== f.owner) ||
      (f.device !== undefined && i.device !== f.device) ||
      (f.version !== undefined && i.version !== f.version)
    )
      return false;
    const text = [
      i.id,
      i.title,
      i.description,
      i.device,
      i.version,
      rule(i),
      i.owner || "Unassigned",
      i.resolution,
      i.status,
      i.severity,
      ...i.history.map((x) => x.text),
    ].join(" ");
    return search(text, {
      status: i.status,
      owner: i.owner || "Unassigned",
      severity: i.severity,
      device: i.device,
      version: i.version,
      source: rule(i),
      resolution: i.resolution ?? "Unresolved",
    });
  });
  const rows = base
    .filter((i) => inStatus(i, f.status))
    .sort(
      (a, b) =>
        (f.sort === "severity"
          ? severities.indexOf(a.severity) - severities.indexOf(b.severity)
          : 0) ||
        (f.sort === "oldest" ? a.created - b.created : b.created - a.created),
    );
  const update = (key: string, value?: string) => {
    const filters = { ...f };
    if (key === "rule") delete filters.exactRule;
    if (
      key === "resolution" &&
      value !== undefined &&
      (value || filters.status === "Resolved")
    )
      delete filters.status;
    if (
      key === "status" &&
      value !== undefined &&
      filters.resolution !== undefined &&
      (value === "Resolved") !== Boolean(filters.resolution)
    )
      delete filters.resolution;
    if (value === undefined) delete filters[key];
    else filters[key] = value;
    return M.Filter({ filters });
  };
  const filter = (
    key: string,
    label: string,
    choices: readonly (readonly [string, string])[],
  ) =>
    select(h, label, f[key] ?? "*", [["*", label], ...choices], (v) =>
      update(key, v === "*" ? undefined : v),
    );
  const check = (label: string, checked: boolean, ids: readonly string[]) =>
    h.input
      .attr("type", "checkbox")
      .attr("aria-label", label)
      .checked(checked)
      .on("change", M.Select({ ids }));
  const groups = Map.groupBy(rows, (i) =>
    f.group === "rule"
      ? rule(i)
      : f.group === "status"
        ? i.status
        : f.group === "resolution"
          ? (i.resolution ?? "Unresolved")
          : "",
  );
  const row = (i: Incident) => {
    const active = selected.includes(i.id);
    return h.tr
      .key(i.id)
      .class(active && "iw-selected")
      .children(
        h.td.children(
          check(
            "Select " + i.id,
            active,
            active ? selected.filter((id) => id !== i.id) : [...selected, i.id],
          ),
        ),
        h.td.children(
          h.button
            .class("iw-ticket")
            .on("click", openTickets([i.id]))
            .children(i.title),
          h.div
            .class("iw-meta")
            .children(
              i.id,
              " · ",
              i.ruleId ? i.device || "Unknown device" : "Human report",
              i.version ? " · " + i.version : "",
            ),
        ),
        h.td.children(severityBadge(h, i.severity)),
        h.td.children(
          h.span.class("iw-status", "iw-" + i.status).children(i.status),
          i.resolution && h.div.class("iw-meta").children(i.resolution),
        ),
        h.td.children(ownerBadge(h, i.owner)),
        h.td.children(
          h.time.attr("title", date(i.created)).children(age(i.created, now)),
        ),
      );
  };
  const clear = M.Filter({
    filters: {
      ...(f.sort ? { sort: f.sort } : {}),
      ...(f.group ? { group: f.group } : {}),
    },
  });
  return h.div.class("iw-inbox").children(
    title(
      h,
      "Incident inbox",
      "Review reports, assign owners and track investigations.",
      [
        button(h, {
          label: h.span
            .class("iw-line")
            .children(icon(h, "plus"), "Report incident"),
          variant: "primary",
          onClick: newReport,
        }),
      ],
    ),
    h.div.class("iw-counts").children(
      ["Open", "New", "Investigating", "Resolved"].map((s) => {
        const count = incidents.filter((i) => inStatus(i, s)).length;
        const label =
          s === "Open" ? "Open incidents" : s === "New" ? "Needs triage" : s;
        const detail =
          s === "Open"
            ? incidents.filter(
                (i) => inStatus(i, s) && i.severity === "Critical",
              ).length + " critical"
            : s === "Resolved"
              ? "Closed incidents"
              : incidents.filter((i) => inStatus(i, s) && !i.owner).length +
                " unassigned";
        return h.button
          .class("wb-card", "iw-count", "iw-" + s)
          .on("click", M.Filter({ filters: { status: s } }))
          .attr("aria-pressed", f.status === s ? "true" : "false")
          .attr("title", "Show all " + s.toLowerCase() + " incidents")
          .children(
            h.span.class("iw-status").children(label),
            h.strong.children(String(count)),
            h.span.children(detail),
          );
      }),
    ),
    h.section
      .class("wb-card iw-queue")
      .attr("aria-label", "Incident queue")
      .children(
        h.div.class("iw-tools").children(
          h.label.class("iw-search").children(
            icon(h, "search"),
            h.input
              .attr("type", "search")
              .attr("aria-label", "Search incidents")
              .attr("placeholder", "Search incidents or try owner:unassigned…")
              .value(f.q ?? "")
              .on("input", (e) => update("q", e.value || undefined)),
          ),
          filter("status", "All statuses", options(["Open", ...statuses])),
          filterToggle(h, m.scopeOpen),
          viewBar(h, m, "inbox", f),
        ),
        m.scopeOpen &&
          h.div.class("iw-tools", "iw-inbox-filters").children(
            filter("rule", "All sources", [
              ["manual", "Human report"],
              ...rules.map((r) => [r.id, names.get(r.id) ?? r.name] as const),
            ]),
            filter("severity", "All severities", options(severities)),
            filter("owner", "All assignees", [
              ["", "Unassigned"],
              ...options(owners),
            ]),
            filter("days", "Any time", [
              ["7", "Last 7 days"],
              ["30", "Last 30 days"],
            ]),
            filter("resolution", "All resolutions", [
              ["", "Unresolved"],
              ...options(resolutions),
            ]),
            filter(
              "device",
              "All devices",
              options(
                [...new Set(incidents.map((i) => i.device))]
                  .filter(Boolean)
                  .sort(),
              ),
            ),
            filter(
              "version",
              "All versions",
              options(
                [...new Set(incidents.map((i) => i.version))]
                  .filter(Boolean)
                  .sort(),
              ),
            ),
            h.small.children(
              'Search within these filters. Try owner:unassigned -severity:low or owner:"Sam Patel". Other fields include status, device, version, source and resolution.',
            ),
          ),
        h.div.class("iw-tools iw-secondary").children(
          h.strong
            .attr("aria-live", "polite")
            .children(
              rows.length + " incident" + (rows.length === 1 ? "" : "s"),
            ),
          [
            "severity",
            "owner",
            "rule",
            "resolution",
            "days",
            "device",
            "version",
            "exactRule",
          ].map(
            (key) =>
              f[key] !== undefined &&
              button(h, {
                size: "small",
                label: h.span
                  .class("iw-line")
                  .children(
                    key === "exactRule" || key === "rule"
                      ? (names.get(f[key] ?? "") ?? "Human report")
                      : key === "days"
                        ? "Last " + f.days + " days"
                        : f[key] ||
                          (key === "owner"
                            ? "Unassigned"
                            : key === "resolution"
                              ? "Unresolved"
                              : "Unknown"),
                    icon(h, "x"),
                  ),
                className: "iw-active-filter",
                onClick: update(key),
              }).attr("aria-label", "Remove " + key + " filter"),
          ),
          f.owner === undefined &&
            button(h, {
              label: "Unassigned",
              size: "small",
              variant: "ghost",
              onClick: update("owner", ""),
            }),
          !f.severity &&
            button(h, {
              label: "Critical",
              size: "small",
              variant: "ghost",
              onClick: update("severity", "Critical"),
            }),
          Object.keys(f).some((k) => !["sort", "group"].includes(k)) &&
            button(h, {
              label: "Clear filters",
              variant: "ghost",
              size: "small",
              onClick: clear,
            }),
          h.div.class("iw-spacer"),
          select(
            h,
            "Group by",
            f.group ?? "",
            [
              ["", "No grouping"],
              ["rule", "Group by rule"],
              ["status", "Group by status"],
              ["resolution", "Group by resolution"],
            ],
            (v) => update("group", v),
          ),
          select(
            h,
            "Sort by",
            f.sort ?? "",
            [
              ["", "Newest first"],
              ["oldest", "Oldest first"],
              ["severity", "Severity first"],
            ],
            (v) => update("sort", v),
          ),
        ),
        selected.length > 0 &&
          h.div.class("iw-tools iw-bulk").children(
            selected.length + " selected",
            button(h, {
              label: "Triage selected",
              variant: "primary",
              size: "small",
              onClick: openTickets(selected),
            }),
            button(h, {
              label: "Deselect",
              size: "small",
              onClick: M.Select({ ids: [] }),
            }),
          ),
        rows.length
          ? h.div.class("iw-scroll").children(
              h.table.attr("aria-label", "Incidents").children(
                h.thead.children(
                  h.tr.children(
                    h.th.children(
                      check(
                        "Select all matching incidents",
                        selected.length === rows.length,
                        selected.length === rows.length
                          ? []
                          : rows.map((i) => i.id),
                      ),
                    ),
                    [
                      "Incident",
                      "Severity",
                      "Status",
                      "Assignee",
                      "Reported",
                    ].map((label) => h.th.children(label)),
                  ),
                ),
                Array.from(groups, ([name, items]) =>
                  h.tbody.key(name || "all").children(
                    name &&
                      h.tr.children(
                        h.th
                          .attr("colspan", "6")
                          .attr("scope", "rowgroup")
                          .children(name + " · " + items.length),
                      ),
                    items.map(row),
                  ),
                ),
              ),
            )
          : h.div
              .class("iw-empty")
              .children(
                h.h2.children("No matching incidents"),
                button(h, { label: "Show all incidents", onClick: clear }),
              ),
      ),
  );
}
