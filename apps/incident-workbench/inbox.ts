import { Popover } from "effect/ui/kit";
import { title, type Child, type H } from "@dsiem/workbench-ui";
import { searchSelect } from "./search-picker";
import { assignee } from "./people";
import { icon, selectField } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { compareIncidents } from "./inbox-order";
import { relatedLinks } from "./related";
import { periodStart } from "./analytics";
import {
  statuses,
  severities,
  resolutions,
  lineage,
  type Incident,
} from "./domain";
import { incidentLink, M, type Model, type Msg } from "./model";
import { openTickets, inspection } from "./tickets";
import { age, date, menuField, options, ownerBadge, severityBadge } from "./ui";

const inStatus = (i: Incident, status: string | undefined) =>
  !status ||
  (status === "Open" ? i.status !== "Resolved" : i.status === status);
const source = (i: Incident) => i.ruleId ?? "manual";

function filterPopover(
  h: H<Msg>,
  open: boolean,
  count: number,
  fields: () => Child<Msg>[],
) {
  return Popover(h, {
    key: "inbox-filters",
    props: {
      open,
      align: "start",
      sideOffset: 6,
      collisionPadding: 10,
      positionMethod: "fixed",
    },
    onEmit: {
      RequestedOpen: () => M.ShowFilters({ open: true }),
      RequestedClose: () => M.ShowFilters({ open: false }),
      Settled: () => undefined,
    },
    view: (popup) =>
      h.div.children(
        popup
          .trigger({
            element: h.button.class("wb-btn wb-btn-outline wb-btn-default"),
          })
          .children(
            icon(h, "filter"),
            count ? "Filters (" + count + ")" : "Filters",
          ),
        popup
          .portal(h.div)
          ?.children(
            popup
              .positioner(h.div)
              .children(
                popup
                  .popup(h.div.class("wb-action-menu iw-filters"))
                  .children(
                    h.div
                      .class("iw-filter-heading")
                      .children(
                        popup.title(h.h2).children("Inbox filters"),
                        popup
                          .close(
                            h.button
                              .class("wb-btn wb-btn-ghost wb-btn-icon")
                              .attr("aria-label", "Close filters"),
                          )
                          .children(icon(h, "x")),
                      ),
                    ...fields(),
                  ),
              ),
          ),
      ),
  });
}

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
  const terms = (f.q ?? "").toLowerCase().trim().split(/\s+/);
  const base = incidents.filter((i) => {
    if (
      i.created < start ||
      (f.rule &&
        source(i) !== f.rule &&
        !paths.get(source(i))?.some((r) => r.id === f.rule)) ||
      (f.exactRule && source(i) !== f.exactRule) ||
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
      ...i.history.flatMap((x) => [x.actor, x.text]),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((t) => text.includes(t));
  });
  const matching = (filters: typeof f) =>
    base.filter(
      (i) =>
        inStatus(i, filters.status) &&
        (filters.resolution === undefined ||
          (i.resolution ?? "") === filters.resolution),
    );
  const rows = matching(f).sort((a, b) => compareIncidents(a, b, f.sort));
  const changed = (key: string, value?: string) => {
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
    return filters;
  };
  const update = (key: string, value?: string) =>
    M.Filter({
      filters: changed(key, value),
      keepSelection: key === "sort" || key === "group",
    });
  const filter = (
    key: string,
    label: string,
    choices: readonly (readonly [string, string])[],
  ) =>
    selectField(
      h,
      label,
      f[key] ?? "*",
      Object.fromEntries([["*", label], ...choices]),
      (v) => update(key, v === "*" ? undefined : v),
    );
  const panelKeys = ["severity", "owner", "rule", "resolution"];
  const reset = { ...f };
  for (const key of panelKeys) delete reset[key];
  const filterFields = () => [
    menuField(
      h,
      "Severity",
      filter("severity", "All severities", options(severities)),
    ),
    menuField(
      h,
      "Assignee",
      assignee(
        h,
        incidents,
        "All assignees",
        f.owner ?? "*",
        (v) => update("owner", v === "*" ? undefined : v),
        { fallback: "All assignees" },
      ),
    ),
    menuField(
      h,
      "Source",
      searchSelect(
        h,
        "All sources",
        f.rule ?? "*",
        [
          ["*", "All sources"],
          ["manual", "Human report"],
          ...rules.map((r) => [r.id, names.get(r.id) ?? r.name] as const),
        ],
        (v) => update("rule", v === "*" ? undefined : v),
        { search: "rules" },
      ),
    ),
    menuField(
      h,
      "Resolution",
      filter("resolution", "All resolutions", [
        ["", "Unresolved"],
        ...options(resolutions),
      ]),
    ),
    h.div.class("iw-filter-footer").children(
      h.span
        .attr("role", "status")
        .children(
          rows.length +
            (rows.length === 1 ? " matching incident" : " matching incidents"),
        ),
      button(h, {
        label: "Reset",
        variant: "ghost",
        size: "small",
        disabled: panelKeys.every((key) => f[key] === undefined),
        onClick: M.Filter({ filters: reset }),
      }).attr("title", "Reset severity, assignee, source and resolution"),
    ),
  ];
  const check = (label: string, checked: boolean, ids: readonly string[]) =>
    h.label
      .class("iw-check")
      .children(
        h.input
          .attr("type", "checkbox")
          .attr("aria-label", label)
          .checked(checked)
          .on("change", M.Select({ ids })),
      );
  const groups = Map.groupBy(rows, (i) =>
    f.group === "rule"
      ? rule(i)
      : f.group === "status"
        ? i.status
        : f.group === "resolution"
          ? (i.resolution ?? "Unresolved")
          : "",
  );
  const sections = Array.from(groups, ([name, items]) => {
    const key = JSON.stringify([f.group, name]);
    return {
      key,
      name,
      items,
      collapsed: !!name && m.collapsedGroups.includes(key),
    };
  });
  const groupKeys = sections
    .filter((section) => section.name)
    .map((section) => section.key);
  const groupAction = (collapsed: boolean) =>
    button(h, {
      label: collapsed ? "Collapse all" : "Expand all",
      variant: "ghost",
      size: "small",
      disabled: sections.every((section) => section.collapsed === collapsed),
      onClick: M.SetGroupsCollapsed({ groups: groupKeys, collapsed }),
    });
  const groupHeading = ({
    key,
    name,
    items,
    collapsed,
  }: (typeof sections)[number]) => {
    const hiddenSelection = collapsed
      ? items.filter((i) => selected.includes(i.id)).length
      : 0;
    return h.tr.class("iw-group").children(
      h.th
        .attr("colspan", "7")
        .attr("scope", "rowgroup")
        .children(
          h.button
            .attr("type", "button")
            .attr("aria-expanded", collapsed ? "false" : "true")
            .on(
              "click",
              M.SetGroupsCollapsed({ groups: [key], collapsed: !collapsed }),
            )
            .children(
              icon(h, collapsed ? "chevron-right" : "chevron-down"),
              name + " · " + items.length,
              hiddenSelection > 0 &&
                h.span.children(hiddenSelection + " selected"),
            ),
        ),
    );
  };
  const ordered = sections.flatMap((group) =>
    group.collapsed ? [] : group.items,
  );
  const current = ordered.find((i) => i.id === m.preview) ?? ordered[0];
  const index = current ? ordered.indexOf(current) : -1;
  const row = (i: Incident) => {
    const active = selected.includes(i.id);
    return h.tr
      .key(i.id)
      .id("row-" + i.id)
      .class("iw-row", active && "iw-selected", current === i && "iw-current")
      .children(
        h.td.children(
          check(
            "Select " + i.id,
            active,
            active ? selected.filter((id) => id !== i.id) : [...selected, i.id],
          ),
        ),
        h.td.children(severityBadge(h, i.severity)),
        h.td.children(
          h.a
            .class("iw-ticket")
            .attr("href", incidentLink(i.id, f))
            .children(i.title),
          h.div
            .class("iw-meta")
            .children(
              h.span.class("iw-id").children(i.id),
              " · ",
              i.device || (i.ruleId ? "Unknown device" : "Human report"),
              i.version ? " · " + i.version : "",
            ),
        ),
        h.td.children(
          h.span.class("iw-status", "iw-" + i.status).children(i.status),
          i.resolution && h.div.class("iw-meta").children(i.resolution),
        ),
        h.td.children(ownerBadge(h, i.owner)),
        h.td.children(
          h.time.attr("title", date(i.created)).children(age(i.created, now)),
        ),
        h.td.children(
          m.split &&
            button(h, {
              className: "iw-preview-trigger",
              label: icon(h, "panel-right"),
              size: "icon",
              variant: "ghost",
              onClick: M.Preview({ id: i.id }),
            }).attrs({
              "aria-label": "Preview " + i.id,
              title: "Preview " + i.id,
              "aria-controls": "incident-preview",
              "aria-pressed": current === i ? "true" : "false",
            }),
          button(h, {
            className: "iw-open-trigger",
            label: icon(h, "pencil"),
            size: "icon",
            variant: "ghost",
            onClick: openTickets([i.id]),
          }).attrs({ "aria-label": "Triage " + i.id, title: "Triage " + i.id }),
        ),
      );
  };
  const clear = M.Filter({
    filters: {
      ...(f.sort && { sort: f.sort }),
      ...(f.group && { group: f.group }),
    },
  });
  const facets = [
    ["severity", f.severity],
    ["owner", f.owner || "Unassigned"],
    ["rule", names.get(f.rule ?? "") ?? "Human report"],
    ["resolution", f.resolution || "Unresolved"],
    ["days", "Last " + f.days + " days"],
    ["device", "Device · " + (f.device || "Unknown")],
    ["version", "Version · " + (f.version || "Unknown")],
    ["exactRule", "Only " + names.get(f.exactRule ?? "")],
  ] as const;
  const applied = facets.filter(([key]) => f[key] !== undefined);
  const step = (direction: -1 | 1) => {
    const next = ordered[index + direction];
    const label = direction === -1 ? "Previous incident" : "Next incident";
    return button(h, {
      label: icon(h, direction === -1 ? "chevron-left" : "chevron-right"),
      size: "icon",
      variant: "ghost",
      disabled: !next,
      ...(next && { onClick: M.Preview({ id: next.id }) }),
    }).attrs({ "aria-label": label, title: label });
  };
  return h.div.class("iw-inbox", m.split && "iw-split").children(
    title(
      h,
      "Incident inbox",
      rows.filter((i) => i.severity === "Critical").length +
        " critical · " +
        rows.filter((i) => !i.owner).length +
        " unassigned · " +
        rows.length +
        " total in this view",
    ),
    h.div
      .class("iw-tabs")
      .attrs({ role: "group", "aria-label": "Incident status" })
      .children(
        ["Open", ...statuses, ""].map((status) => {
          const filters = changed("status", status || undefined);
          return h.button
            .class("iw-tab", "iw-" + status)
            .attr(
              "aria-pressed",
              (f.status ?? "") === status ? "true" : "false",
            )
            .on("click", M.Filter({ filters }))
            .children(
              h.span.class(status && "iw-status").children(status || "All"),
              h.span
                .class("iw-total")
                .children(String(matching(filters).length)),
            );
        }),
      ),
    h.div.class("iw-tools iw-toolbar").children(
      filterPopover(h, m.filtering, applied.length, filterFields),
      h.label.class("iw-search").children(
        icon(h, "search"),
        h.input
          .class("wb-input")
          .attr("type", "search")
          .attr("aria-label", "Search incidents")
          .attr("placeholder", "Search incidents, devices, notes…")
          .value(f.q ?? "")
          .on("input", (e) => update("q", e.value || undefined)),
      ),
      selectField<Msg, Record<string, string>>(
        h,
        "Group by",
        f.group ?? "",
        {
          "": "No grouping",
          rule: "Group by rule",
          status: "Group by status",
          resolution: "Group by resolution",
        },
        (v) => update("group", v || undefined),
      ),
      h.div
        .class("iw-sort")
        .children(
          selectField<Msg, Record<string, string>>(
            h,
            "Sort by",
            f.sort ?? "",
            {
              "": "Needs attention",
              newest: "Newest first",
              oldest: "Oldest first",
              severity: "Severity first",
            },
            (v) => update("sort", v || undefined),
          ),
        )
        .attr(
          "title",
          "Needs attention ranks by severity, then unassigned, new and most recent.",
        ),
      button(h, {
        label: icon(h, "panel-right"),
        size: "icon",
        className: "iw-toggle",
        onClick: M.TogglePreview(),
      }).attrs({
        "aria-label": "Incident preview",
        "aria-pressed": m.split ? "true" : "false",
        title: m.split ? "Show full table" : "Show incident preview",
      }),
    ),
    (applied.length > 0 || f.q) &&
      h.div.class("iw-tools iw-chips").children(
        applied.map(([key, label]) =>
          button(h, {
            size: "small",
            label: h.span.class("iw-line").children(label, icon(h, "x")),
            onClick: update(key),
          }).attr("aria-label", "Remove " + label),
        ),
        button(h, {
          label: "Clear filters",
          variant: "ghost",
          size: "small",
          onClick: clear,
        }),
      ),
    h.div.class("iw-panes", !!current && "iw-populated").children(
      h.section
        .class("wb-card iw-queue")
        .attr("aria-label", "Incident queue")
        .children(
          groupKeys.length > 0 &&
            h.div
              .class("iw-group-actions")
              .children(
                h.span.children(
                  groupKeys.length +
                    (groupKeys.length === 1 ? " group" : " groups"),
                ),
                groupAction(false),
                groupAction(true),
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
                        "Severity",
                        "Incident",
                        "Status",
                        "Assignee",
                        "Reported",
                        "Actions",
                      ].map((label) =>
                        h.th.children(
                          label,
                          label === "Incident" &&
                            h.span
                              .class("iw-result")
                              .attr("aria-live", "polite")
                              .children(" · " + rows.length),
                        ),
                      ),
                    ),
                  ),
                  sections.map((group) =>
                    h.tbody
                      .key(group.key)
                      .children(
                        group.name && groupHeading(group),
                        !group.collapsed && group.items.map(row),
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
      current &&
        m.split &&
        h.aside
          .id("incident-preview")
          .class("wb-card iw-preview")
          .attr("aria-label", "Incident preview")
          .children(
            h.div.class("iw-preview-nav").children(
              h.span.class("iw-id").children(current.id),
              button(h, {
                label: h.span
                  .class("iw-line")
                  .children(icon(h, "pencil"), "Triage incident"),
                variant: "primary",
                size: "small",
                onClick: openTickets([current.id]),
              }),
              h.div.class("iw-spacer"),
              index + 1 + " of " + ordered.length,
              step(-1),
              step(1),
            ),
            h.div
              .key(current.id)
              .class("iw-preview-body")
              .children(
                ...inspection(h, current, m),
                relatedLinks(h, current, incidents, f, "preview"),
              ),
          ),
    ),
  );
}
