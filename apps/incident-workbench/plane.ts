import { filterChip, filterPopover } from "./filter-popover";
import { searchSelect } from "./search-picker";
import { timeReadout, timeWindows } from "./time-windows";
import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Destination, type Model, type Msg } from "./model";
import { menuField, options, select, severityBadge, navCount } from "./ui";
import { assignmentControl, claim } from "./assignment";
import { incidentBrief } from "./incident-brief";
import { investigationContext } from "./investigation-context";
import { openTickets } from "./tickets";
import { activity } from "./discussion-view";
import {
  study,
  capture,
  stamp,
  total,
  type Actions,
  type Investigation,
} from "./study";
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
  const s = study(w, f);
  const ticket = s.ticket;
  if (!ticket)
    return h.div
      .class("ip")
      .children(
        h.h1.children("Incident unavailable"),
        h.a
          .class("iw-text-link")
          .attr("href", "#inbox")
          .children("Choose another investigation"),
      );
  const applied = [
    {
      keys: ["anchor"],
      label: f.anchor === undefined ? "" : s.anchor || "Incident opening",
    },
    { keys: ["scope", "device"], label: f.scope || f.device ? s.label : "" },
    { keys: ["version"], label: s.version },
    {
      keys: ["lookback"],
      label: s.contextFrom < s.from ? f.lookback + " min earlier" : "",
    },
  ];
  const scopeCount = applied.filter(({ label }) => label).length;
  const lens =
    f.lens === "signals"
      ? "signals"
      : (tabs.find(([id]) => id === f.lens)?.[0] ??
        (f.pattern ? "changes" : "timeline"));
  const go = (
    filters: Record<string, string>,
    replace = false,
    destination?: typeof Destination.Type,
  ) => M.Study({ filters, replace, ...(destination ? { destination } : {}) });
  const clearScope = (keys: string[]) => {
    const next = { ...f };
    for (const key of [...keys, "pin", "patternPage", "samplePage"])
      delete next[key];
    return go(next);
  };
  const timeKeys = ["from", "to", "baselineFrom", "baselineTo"];
  const offersTimeEditor =
    lens === "timeline" ||
    lens === "signals" ||
    lens === "changes" ||
    lens === "checks";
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
  const devices = [
    ...new Set([...s.inventory.map((d) => d.device), s.target].filter(Boolean)),
  ].sort();
  const versions = [
    ...new Set(s.inventory.map((d) => d.version).filter(Boolean)),
  ].sort();
  const count = total(s.logs, s.from, s.to);
  const raw = {
    incident: ticket.id,
    device: s.selected === "device" ? s.target : "",
    version: s.version,
    returnTo: new URLSearchParams(f).toString(),
    from: String(s.contextFrom),
    to: String(s.to - 1),
  };
  const allLogs = [...s.logs, ...s.peerLogs];
  const pins = pinsFor(m, s);
  const saved = pins.find((p) => String(p.id) === f.pin);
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
  const panel = () => {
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
          button(h, {
            label: "Read incident report",
            onClick: openTickets([ticket.id]),
          }),
        ),
      );
    }
    const content = () => {
      switch (lens) {
        case "activity":
          return activity(h, m, ticket, "workspace");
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
  };
  return h.div.class("ip").children(
    h.header.class("ib-header").children(
      h.div.class("ip-head", "ip-row").children(
        h.div.children(
          h.h1.children(ticket.title),
          h.div
            .class("ip-meta")
            .children(
              severityBadge(h, ticket.severity),
              h.span
                .class("iw-status", "iw-" + ticket.status)
                .children(ticket.status),
              ticket.resolution,
              h.small
                .class("ip-window")
                .children(
                  [
                    !ticket.openingMetric && ticket.device,
                    "Opened " + stamp(ticket.created) + " UTC",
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
          !m.details && assignmentControl(h, m, ticket),
          !m.details && claim(h, m, ticket),
          button(h, {
            label: "Incident details",
            variant: "primary",
            onClick:
              m.details?.id === ticket.id
                ? M.ToggleDetails()
                : openTickets([ticket.id]),
          }).attr(
            "aria-expanded",
            m.details?.id === ticket.id ? "true" : "false",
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
            ),
          ),
        ),
      ),
    ),
    incidentBrief(h, ticket, s),
    investigationContext(h, m, ticket),
    h.section
      .class("wb-card", "ip-controls")
      .attr("aria-label", "Investigation scope")
      .children(
        h.div.class("ip-toolbar", "ip-row").children(
          filterPopover(h, {
            id: "investigation-filters",
            title: "Investigation filters",
            open: m.scopeMenu === "filters",
            count: scopeCount,
            onOpenChange: (open) => M.ShowScope({ menu: "filters", open }),
            fields: () => [
              menuField(
                h,
                "Starting symptom",
                searchSelect(
                  h,
                  "Starting symptom",
                  s.anchor,
                  [
                    ["", "Incident opening"],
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
            ],
            summary:
              fmt(s.deviceCount) +
              (s.deviceCount === 1 ? " device · " : " devices · ") +
              fmt(count) +
              (count === 1 ? " log event in focus" : " log events in focus"),
            reset: {
              message: clearScope(applied.flatMap(({ keys }) => keys)),
              disabled: scopeCount === 0,
              title: "Reset investigation filters",
            },
          }),
          offersTimeEditor &&
            timeWindows(h, {
              s,
              actions,
              open: m.scopeMenu === "time",
              reset: clearScope([...timeKeys, "cursor", "zoom"]),
              canReset: timeKeys.some((key) => Boolean(f[key])),
            }),
          h.div.class("iw-spacer"),
          offersTimeEditor
            ? timeReadout(h, s)
            : h.small.children(
                [
                  s.anchor,
                  fmt(s.deviceCount) +
                    (s.deviceCount === 1 ? " device" : " devices"),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
          !!m.back.length &&
            button(h, {
              label: "Undo",
              className: "ip-time-undo",
              onClick: M.Undo(),
            }),
        ),
        scopeCount > 0 &&
          h.div
            .class("ip-applied")
            .attr("role", "group")
            .attr("aria-label", "Applied filters")
            .children(
              applied.map(
                ({ keys, label }) =>
                  label && filterChip(h, label, clearScope(keys)),
              ),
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
      .class("ip-tabs iw-section-nav")
      .attr("aria-label", "Investigation views")
      .children(
        tabs.map(([id, label]) => {
          const count = id === "evidence" ? pins.length : null;
          return h.button
            .key(id)
            .class("iw-section-link")
            .attrs({
              type: "button",
              "aria-label": count === null ? label : label + " · " + count,
              "aria-pressed":
                id === lens || (id === "timeline" && lens === "signals")
                  ? "true"
                  : "false",
            })
            .on("click", set({ lens: id }, "panel"))
            .children(label, count !== null && navCount(h, count));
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
