import { filterChip, filterPopover } from "./filter-popover";
import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import {
  investigationLink,
  M,
  type Destination,
  type Model,
  type Msg,
} from "./model";
import { field, menuField, options, select, severityBadge } from "./ui";
import { assignmentControl, claim } from "./assignment";
import { incidentBrief } from "./incident-brief";
import { conclusionPanel } from "./conclusion-panel";
import { relatedLinks } from "./related";
import { openTickets } from "./tickets";
import { activity } from "./discussion-view";
import {
  study,
  capture,
  studyFilters,
  clock,
  stamp,
  total,
  minute,
  type Actions,
  type Investigation,
} from "./study";
import { launch } from "./launch";
import { tracks } from "./tracks";
import { changes, leadPreview } from "./patterns";
import { sequence } from "./sequence";
import { finder } from "./finder";
import { checks, trail, pinsFor } from "./trail";
import { comparisons } from "./comparison";
import "./patterns.css";
import "./plane.css";

const fmt = (n: number) => n.toLocaleString("en");
const url = (path: string, filters: Record<string, string>) =>
  "#" + path + "?" + new URLSearchParams(filters);
const tabs = [
  ["timeline", "Timeline"],
  ["changes", "Log changes"],
  ["checks", "Compare & test"],
  ["activity", "Activity"],
  ["evidence", "Evidence"],
] as const;
function intervals(h: H<Msg>, s: Investigation, a: Actions) {
  const iso = (at: number) => new Date(at).toISOString().slice(0, -1);
  const edit = (
    label: string,
    key: string,
    value: number,
    min: number,
    max: number,
  ) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attrs({
          type: "datetime-local",
          step: "0.001",
          min: iso(min),
          max: iso(max),
        })
        .value(iso(value))
        .on("change", (e) => {
          const time = Date.parse(e.value + "Z");
          if (time >= min && time <= max) return a.set({ [key]: String(time) });
        }),
    );
  return h.details
    .class("ip-precise")
    .children(
      h.summary.children("Edit focus and baseline · UTC"),
      h.div
        .class("ip-interval-fields")
        .children(
          edit("Focus start", "from", s.from, s.start, s.to - 1),
          edit("Focus end", "to", s.to, s.from + 1, s.end),
          edit(
            "Baseline start",
            "baselineFrom",
            s.baselineFrom,
            s.start,
            s.baselineTo - 1,
          ),
          edit(
            "Baseline end",
            "baselineTo",
            s.baselineTo,
            s.baselineFrom + 1,
            s.end,
          ),
        ),
      h.small.children(
        "End times are exclusive. Choose a baseline before focus for hypothesis checks.",
      ),
    );
}
function comparison(h: H<Msg>, s: Investigation, a: Actions) {
  if (!s.synthetic)
    return h.div
      .class("ip-hint")
      .children(
        "Retained submissions only. A gap may indicate missing observations. Expand the preceding context to inspect earlier activity.",
      );
  let affected = 0,
    all = 0;
  for (const rows of [s.logs, s.peerLogs])
    for (const l of rows) {
      if (
        l.pattern !== "Collector request timeout" ||
        l.at < s.from ||
        l.at >= s.to
      )
        continue;
      all += l.count;
      if (s.affected.has(l.device)) affected += l.count;
    }
  const n = [...s.devices].filter((d) => s.affected.has(d)).length;
  return h.div.class("ip-cohort", "ip-row").children(
    icon(h, "users"),
    h.span.children(
      all
        ? [
            h.strong.children(
              fmt(affected) + " of " + fmt(all) + " collector timeouts",
            ),
            " occurred on the " + n + " canaries during focus.",
          ]
        : "No collector timeouts in either cohort during focus.",
    ),
    button(h, {
      label: "Focus canaries · " + n,
      onClick: a.set({ scope: "affected" }),
    }),
    button(h, {
      label:
        "Inspect unaffected · " +
        [...s.devices].filter((d) => s.controls.has(d)).length,
      onClick: a.set({ scope: "peers" }),
    }),
  );
}
export function plane(h: H<Msg>, m: Model, observe: Msg) {
  const w = m.snapshot.workspace,
    f = m.filters;
  if (!Object.keys(f).length || f.start === "1") return launch(h, m, observe);
  const s = study(w, f);
  if (f.incident && !s.ticket)
    return h.div
      .class("ip")
      .children(
        h.h1.children("Incident unavailable"),
        h.a.attr("href", "#telemetry").children("Choose another investigation"),
      );
  const scopeFields = [
    { keys: ["anchor"], active: f.anchor !== undefined },
    { keys: ["scope", "device"], active: Boolean(f.scope || f.device) },
    { keys: ["version"], active: Boolean(f.version) },
    {
      keys: ["from", "to", "baselineFrom", "baselineTo"],
      active: Boolean(f.from || f.to || f.baselineFrom || f.baselineTo),
    },
    { keys: ["lookback"], active: s.contextFrom < s.from },
  ];
  const scopeCount = scopeFields.filter((field) => field.active).length;
  const reset = { ...f };
  for (const { keys } of scopeFields) for (const key of keys) delete reset[key];
  for (const key of ["cursor", "zoom", "pin", "patternPage", "samplePage"])
    delete reset[key];
  if (!s.ticket) {
    reset.source = s.synthetic ? "recording" : "records";
    reset.center = String(s.pivot);
    reset.windowStart = String(s.start);
    reset.windowEnd = String(s.end);
  }

  const availableTabs = tabs.filter(([id]) => id !== "activity" || s.ticket);
  const lens =
    f.lens === "signals"
      ? "signals"
      : (availableTabs.find(([id]) => id === f.lens)?.[0] ??
        (f.pattern ? "changes" : "timeline"));
  const go = (
    filters: Record<string, string>,
    replace = false,
    destination?: typeof Destination.Type,
  ) => M.Study({ filters, replace, ...(destination ? { destination } : {}) });
  const set: Actions["set"] = (patch, destination) => {
    if (destination && !Object.keys(patch).length)
      return go(f, true, destination);
    const next = { ...f, ...patch };
    if (Object.keys(patch).some((key) => key !== "lens")) delete next.pin;
    if (
      [
        "scope",
        "version",
        "device",
        "from",
        "to",
        "lookback",
        "baselineFrom",
        "baselineTo",
      ].some((k) => k in patch)
    ) {
      next.patternPage = "";
      next.samplePage = "";
    }
    return go(
      next,
      ([
        "cursor",
        "logSearch",
        "signalSearch",
        "deviceSearch",
        "facetSearch",
      ].some((k) => k in patch) &&
        !("from" in patch) &&
        !("lens" in patch)) ||
        (destination === "finder" && f.lens === "signals"),
      destination,
    );
  };
  const actions: Actions = {
    set,
    pin: (title, body) =>
      M.Save({
        change: {
          kind: "pin",
          finding: capture(s, m.snapshot.revision, title, body),
        },
      }),
  };
  const presets = s.ticket
    ? [
        {
          id: "spike",
          label: "Spike",
          from: s.pivot - (s.synthetic ? 20000 : 2 * minute),
          to: s.pivot + (s.synthetic ? 220_000 : 3 * minute),
        },
        {
          id: "onset",
          label: "Onset",
          from: s.pivot - 2 * minute,
          to: s.pivot + minute,
        },
        {
          id: "recovery",
          label: "Recovery",
          from: s.pivot + minute,
          to: s.end,
        },
        { id: "full", label: "Full window", from: s.start, to: s.end },
      ]
    : [
        {
          id: "later",
          label: "Second half",
          from: Math.floor((s.start + s.end) / 2),
          to: s.end,
        },
        {
          id: "earlier",
          label: "First half",
          from: s.start,
          to: Math.floor((s.start + s.end) / 2),
        },
        { id: "full", label: "Full window", from: s.start, to: s.end },
      ];
  const preset = presets.find((p) => p.from === s.from && p.to === s.to);
  const devices = [
    ...new Set([...s.inventory.map((d) => d.device), s.target].filter(Boolean)),
  ].sort();
  const versions = [
    ...new Set(s.inventory.map((d) => d.version).filter(Boolean)),
  ].sort();
  const count = total(s.logs, s.from, s.to);
  const raw = {
    incident: s.ticket?.id ?? "",
    device: s.selected === "device" ? s.target : "",
    version: s.version,
    returnTo: new URLSearchParams(f).toString(),
    from: String(s.contextFrom),
    to: String(s.to - 1),
  };
  const allLogs = [...s.logs, ...s.peerLogs];
  const pins = pinsFor(m, s);
  const saved = pins.find((p) => String(p.id) === f.pin);
  const cohort = s.label;
  const chip = (label: string, patch: Record<string, string>) =>
    filterChip(h, label, set(patch));
  const showSequence = lens === "timeline" && s.deviceCount > 0;
  const events = () =>
    sequence(
      h,
      s,
      actions,
      url("observations", {
        ...raw,
        from: String(Math.min(s.baselineFrom, s.contextFrom)),
        to: String(Math.max(s.baselineTo, s.to) - 1),
      }),
    );
  function panel() {
    if (lens === "timeline") {
      if (s.deviceCount)
        return [tracks(h, s, actions), leadPreview(h, s, actions)];
      return h.section.class("wb-card", "ip-panel", "ip-stack").children(
        h.h2.children("No telemetry for this selection"),
        h.p.children(
          "No devices match this window and its filters. Try another device, version or time window.",
        ),
        h.div.class("ip-row").children(
          (s.selected !== "all" || s.version) &&
            button(h, {
              label: "Show all devices and versions",
              onClick: set({ scope: "all", device: "", version: "" }),
            }),
          s.ticket &&
            button(h, {
              label: "Read incident report",
              onClick: openTickets([s.ticket.id]),
            }),
          h.a
            .attr("href", "#telemetry?start=1&entry=fleet")
            .children("Explore another window"),
        ),
      );
    }
    const content = () => {
      switch (lens) {
        case "activity":
          return s.ticket && activity(h, m, s.ticket, "workspace");
        case "signals":
          return finder(h, s, actions);
        case "checks":
          return [comparisons(h, s, actions), checks(h, m, s)];
        case "evidence":
          return trail(h, m, s);
        case "changes":
          return changes(h, s, actions);
      }
    };
    return h.section
      .class("wb-card", "ip-lenses")
      .children(
        lens === "checks" && comparison(h, s, actions),
        h.div.class("ip-panel", "ip-stack").children(content()),
      );
  }
  return h.div.class("ip").children(
    h.header.class("ib-header").children(
      h.nav
        .class("ip-row", "ip-path")
        .attr("aria-label", "Investigation context")
        .children(
          s.ticket &&
            h.a
              .attr(
                "href",
                f.inbox !== undefined
                  ? "#inbox?" + new URLSearchParams(f.inbox)
                  : "#inbox",
              )
              .attr("aria-label", "Back to inbox")
              .children(icon(h, "chevron-left"), "Inbox"),
          s.ticket && icon(h, "chevron-right"),
          s.ticket && h.span.attr("aria-current", "page").children(s.ticket.id),
          !s.ticket &&
            h.a.attr("href", "#telemetry").children("Back to fleet explorer"),
          !s.ticket &&
            h.span.children("Fleet exploration · No linked incident"),
        ),
      h.div.class("ip-head", "ip-row").children(
        h.div.children(
          h.h1.children(
            s.ticket?.title ??
              (s.synthetic ? "Fleet recording" : "Submitted telemetry"),
          ),
          h.div
            .class("ip-meta")
            .children(
              s.ticket && severityBadge(h, s.ticket.severity),
              s.ticket &&
                h.span
                  .class("iw-status", "iw-" + s.ticket.status)
                  .children(s.ticket.status),
              s.ticket && s.ticket.resolution,
              h.small
                .class("ip-window")
                .children(
                  [
                    !s.ticket?.openingMetric && s.ticket?.device,
                    s.ticket
                      ? "Opened " + stamp(s.ticket.created) + " UTC"
                      : stamp(s.start) +
                        " – " +
                        (stamp(s.start).slice(0, 10) ===
                        stamp(s.end).slice(0, 10)
                          ? clock(s.end)
                          : stamp(s.end)) +
                        " UTC",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
              h.span
                .class("ip-tag")
                .children(
                  s.synthetic ? "Synthetic recording" : "Retained telemetry",
                ),
            ),
        ),
        h.div.class("ip-head-actions", "ip-row").children(
          s.ticket && !m.details && assignmentControl(h, m, s.ticket),
          s.ticket && !m.details && claim(h, m, s.ticket),
          s.ticket &&
            button(h, {
              label: "Incident details",
              variant: "primary",
              onClick:
                m.details?.id === s.ticket.id
                  ? M.ToggleDetails()
                  : openTickets([s.ticket.id]),
            }).attr(
              "aria-expanded",
              m.details?.id === s.ticket.id ? "true" : "false",
            ),
          h.details.class("ip-sources").children(
            h.summary
              .class("wb-btn", "wb-btn-outline")
              .children("Data sources", icon(h, "chevron-down")),
            h.div.class("ip-stack").children(
              h.small.children(stamp(s.start) + " – " + stamp(s.end) + " UTC"),
              h.a
                .class("wb-btn", "wb-btn-ghost")
                .attr("href", url("observations", raw))
                .attr(
                  "title",
                  "Search individual submissions in the focus and preceding context. Generated data and cohort filters are excluded.",
                )
                .children(icon(h, "table-2"), "Submitted observations"),
              button(h, {
                label: h.span
                  .class("ip-action")
                  .children(icon(h, "plus"), "Submit telemetry"),
                onClick: observe,
              }),
              s.ticket &&
                h.a
                  .attr(
                    "href",
                    investigationLink({
                      ...studyFilters(s),
                      incident: "",
                      source: s.synthetic ? "recording" : "records",
                      windowStart: String(s.start),
                      windowEnd: String(s.end),
                      pin: "",
                    }),
                  )
                  .children(
                    "Explore this window separately",
                    icon(h, "arrow-up-right"),
                  ),
            ),
          ),
        ),
      ),
    ),
    s.ticket && incidentBrief(h, s.ticket, s),
    s.ticket &&
      h.div
        .class("ip-context-disclosures")
        .children(
          relatedLinks(
            h,
            s.ticket,
            w.incidents,
            f.inbox === undefined
              ? undefined
              : Object.fromEntries(new URLSearchParams(f.inbox)),
            "workspace",
          ),
          conclusionPanel(h, m, s.ticket),
        ),
    h.section
      .class("wb-card", "ip-controls")
      .attr("aria-label", "Investigation scope")
      .children(
        h.div.class("ip-toolbar", "ip-row").children(
          filterPopover(h, {
            id: "investigation-filters",
            title: "Investigation filters",
            open: m.scopeOpen,
            count: scopeCount,
            onOpenChange: (open) => M.ShowScope({ open }),
            fields: () => [
              menuField(
                h,
                "Starting symptom",
                searchSelect(
                  h,
                  "Starting symptom",
                  s.anchor,
                  [
                    ["", s.ticket ? "Incident opening" : "No reference metric"],
                    ...options(s.signals.map((x) => x.name)),
                  ],
                  (anchor) =>
                    set({
                      anchor,
                      tracks:
                        !anchor || s.tracks.includes(anchor)
                          ? s.tracks.join(",")
                          : [anchor, ...s.tracks].slice(0, 10).join(","),
                    }),
                  { search: "reference metrics" },
                ),
              ),
              menuField(
                h,
                "Device scope",
                searchSelect(
                  h,
                  "Device scope",
                  s.selected === "device" ? "d/" + s.target : s.selected,
                  [
                    ["all", "All devices"],
                    ...(s.synthetic
                      ? ([
                          ["affected", "Affected canaries"],
                          ["peers", "Unaffected peers"],
                        ] as const)
                      : []),
                    ...devices.map((d) => ["d/" + d, d] as const),
                  ],
                  (value) =>
                    set(
                      value.startsWith("d/")
                        ? { scope: "device", device: value.slice(2) }
                        : { scope: value },
                    ),
                  { search: "devices" },
                ),
              ),
              menuField(
                h,
                "Version",
                searchSelect(
                  h,
                  "Version",
                  s.version,
                  [["", "All versions"], ...options(versions)],
                  (version) => set({ version }),
                  { search: "versions" },
                ),
              ),
              menuField(
                h,
                "Focus interval",
                select(
                  h,
                  "Focus interval",
                  preset?.id ?? "custom",
                  [
                    ...(!preset
                      ? [["custom", "Custom interval"] as const]
                      : []),
                    ...presets.map((p) => [p.id, p.label] as const),
                  ],
                  (id) => {
                    const p = presets.find((x) => x.id === id) ?? presets[0]!;
                    return set({
                      from: String(p.from),
                      to: String(p.to),
                      zoom: "0",
                      cursor: String(p.from),
                    });
                  },
                ),
              ),
              menuField(
                h,
                "Preceding context",
                select(
                  h,
                  "Preceding context",
                  f.lookback || "0",
                  [
                    ["0", "None"],
                    ["2", "2 minutes"],
                    ["5", "5 minutes"],
                    ["10", "10 minutes"],
                  ],
                  (lookback) => set({ lookback }),
                ),
              ),
              intervals(h, s, actions),
            ],
            summary:
              fmt(s.deviceCount) +
              (s.deviceCount === 1 ? " device · " : " devices · ") +
              fmt(count) +
              (count === 1 ? " log event in focus" : " log events in focus"),
            reset: {
              message: go(reset),
              disabled: scopeCount === 0,
              title: "Reset investigation filters",
            },
          }),
          s.selected === "all"
            ? h.span.children(cohort + " · " + fmt(s.deviceCount) + " devices")
            : chip(cohort, { scope: "all", device: "" }),
          s.version && chip(s.version, { version: "" }),
          s.contextFrom < s.from &&
            chip(f.lookback + " min earlier", { lookback: "0" }),
          h.span
            .class("ip-summary")
            .children(
              [s.anchor, preset?.label ?? "Custom interval"]
                .filter(Boolean)
                .join(" · "),
            ),
          h.span
            .class("ip-range")
            .children(
              h.strong.children(clock(s.from) + "–" + clock(s.to) + " UTC"),
            ),
          h.div.class("iw-spacer"),
          !!m.back.length &&
            button(h, {
              label: "Undo",
              disabled: !m.back.length,
              onClick: M.Undo(),
            }),
        ),
      ),
    saved &&
      h.details
        .class("ip-hint")
        .children(
          h.summary.children(
            "Saved evidence · " +
              saved.title +
              " · revision " +
              saved.revision +
              " (viewing current data)",
          ),
          h.p.class("ip-text").children(saved.body),
          h.small.children(saved.scope),
          saved.note && h.p.children(saved.note),
        ),
    h.nav
      .class("ip-tabs")
      .attr("aria-label", "Investigation views")
      .children(
        availableTabs.map(([id, label]) => {
          const count = id === "evidence" ? pins.length : null;
          return h.button
            .key(id)
            .class("ip-view")
            .attrs({
              type: "button",
              "aria-label": count === null ? label : label + " · " + count,
              "aria-pressed":
                id === lens || (id === "timeline" && lens === "signals")
                  ? "true"
                  : "false",
            })
            .on("click", set({ lens: id }, "panel"))
            .children(
              label,
              count !== null &&
                h.span.class("ip-count").children(String(count)),
            );
        }),
      ),
    h.div
      .class("ib-work", showSequence && "ib-split")
      .attrs({ id: "study-panel", tabindex: "-1" })
      .children(
        h.div.class("ip-stack").children(panel()),
        showSequence && h.aside.class("ib-side", "ip-stack").children(events()),
      ),
    h.small.children(
      fmt(total(allLogs, s.start, s.end)) +
        " events · " +
        fmt(new Set(allLogs.map((l) => l.pattern)).size) +
        " patterns · " +
        fmt(s.signals.length) +
        " metric families" +
        (s.synthetic
          ? " · " +
            fmt(s.seriesCount) +
            " series · Generated ten-second aggregates and representative messages alongside retained submissions."
          : " · Retained submissions.") +
        " Counts cover both cohorts and the full window.",
    ),
  );
}
