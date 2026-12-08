import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg } from "./model";
import { field, options, select } from "./ui";
import { openTickets } from "./tickets";
import {
  study,
  capture,
  clock,
  stamp,
  total,
  minute,
  type Actions,
  type Investigation,
} from "./study";
import { tracks } from "./tracks";
import { changes } from "./patterns";
import { finder } from "./finder";
import { checks, trail, pinsFor } from "./trail";
import "./patterns.css";
import "./plane.css";

const fmt = (n: number) => n.toLocaleString("en");
const url = (path: string, filters: Record<string, string>) =>
  "#" + path + "?" + new URLSearchParams(filters);
const tabs = [
  ["changes", "Changes"],
  ["signals", "Signal finder"],
  ["checks", "Test hypotheses"],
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
        .class("ip-row")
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
    h.span.children(
      all
        ? fmt(affected) +
            " of " +
            fmt(all) +
            " collector timeouts occurred on the " +
            n +
            " canaries."
        : "No collector timeouts in this interval.",
      " Across both cohorts in focus.",
    ),
    h.div.class("iw-spacer"),
    button(h, {
      label: "Focus canaries · " + n,
      size: "small",
      onClick: a.set({ scope: "affected" }),
    }),
    button(h, {
      label:
        "Inspect unaffected · " +
        [...s.devices].filter((d) => s.controls.has(d)).length,
      size: "small",
      onClick: a.set({ scope: "peers" }),
    }),
  );
}
export function plane(h: H<Msg>, m: Model, observe: Msg) {
  const w = m.snapshot.workspace,
    f = m.filters,
    s = study(w, f);
  const lens = tabs.find(([id]) => id === f.lens)?.[0] ?? "changes";
  const go = (filters: Record<string, string>, replace = false) =>
    M.Study({ filters, replace });
  const set: Actions["set"] = (patch) => {
    const next = { ...f, ...patch };
    delete next.pin;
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
      ["cursor", "logSearch", "signalSearch", "deviceSearch"].some(
        (k) => k in patch,
      ) && !("from" in patch),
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
  const presets = [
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
    { id: "recovery", label: "Recovery", from: s.pivot + minute, to: s.end },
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
  const saved = pinsFor(m, s).find((p) => String(p.id) === f.pin);
  return h.div.class("ip").children(
    h.header.class("ip-head", "ip-row").children(
      h.div.children(
        h.h1.children(s.ticket?.title ?? "Fleet investigation"),
        h.small.children(
          (s.ticket ? s.ticket.id + " · " : "") +
            stamp(s.start) +
            " – " +
            clock(s.end) +
            " UTC",
        ),
      ),
      h.span
        .class("ip-tag")
        .children(
          s.synthetic
            ? "Synthetic recording · " +
                s.signals.length +
                " metrics · " +
                fmt(s.seriesCount) +
                " series"
            : "Retained telemetry",
        ),
      h.div.class("iw-spacer"),
      s.ticket &&
        button(h, {
          label: "Open incident",
          size: "small",
          onClick: openTickets([s.ticket.id]),
        }),
      h.a
        .attr("href", url("observations", raw))
        .attr(
          "title",
          "Search individual submissions in the focus and preceding context. Generated data and cohort filters are excluded.",
        )
        .children("Submitted observations"),
      button(h, {
        label: "Submit telemetry",
        size: "small",
        onClick: observe,
      }),
    ),
    h.section
      .class("wb-card", "ip-controls")
      .attr("aria-label", "Investigation scope")
      .children(
        h.div.class("ip-row").children(
          field(
            h,
            "Investigation",
            select(
              h,
              "Investigation",
              s.ticket?.id ?? "",
              [
                ["", "Latest fleet activity"],
                ...w.incidents.map(
                  (i) => [i.id, i.id + " · " + i.title] as const,
                ),
              ],
              (incident) => go({ incident }),
            ),
          ),
          field(
            h,
            "Starting symptom",
            select(
              h,
              "Starting symptom",
              s.anchor,
              options(s.signals.map((x) => x.name)),
              (anchor) =>
                set({
                  anchor,
                  tracks: s.tracks.includes(anchor)
                    ? s.tracks.join(",")
                    : [anchor, ...s.tracks].slice(0, 10).join(","),
                }),
            ),
          ),
          field(
            h,
            "Device scope",
            select(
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
            ),
          ),
          field(
            h,
            "Version",
            select(
              h,
              "Version",
              s.version,
              [["", "All versions"], ...options(versions)],
              (version) => set({ version }),
            ),
          ),
          field(
            h,
            "Focus interval",
            select(
              h,
              "Focus interval",
              preset?.id ?? "custom",
              [
                ...(!preset ? [["custom", "Custom interval"] as const] : []),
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
          field(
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
          button(h, {
            label: "Undo",
            size: "small",
            disabled: !m.back.length,
            onClick: M.Undo(),
          }),
          button(h, {
            label: "Reset",
            size: "small",
            variant: "ghost",
            onClick: go({ incident: s.ticket?.id ?? "" }),
          }),
        ),
        h.div
          .class("ip-range", "ip-row")
          .children(
            h.strong.children(clock(s.from) + "–" + clock(s.to) + " UTC"),
            fmt(s.deviceCount) +
              " devices · " +
              fmt(count) +
              " log events in focus",
            " · Baseline " + clock(s.baselineFrom) + "–" + clock(s.baselineTo),
            s.contextFrom < s.from && " · Context from " + clock(s.contextFrom),
            h.div.class("iw-spacer"),
            intervals(h, s, actions),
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
    tracks(h, s, actions),
    h.section.class("wb-card", "ip-lenses").children(
      comparison(h, s, actions),
      h.nav
        .class("ip-tabs")
        .attr("aria-label", "Investigation views")
        .children(
          tabs.map(([id, label]) =>
            h.button
              .attr("aria-pressed", id === lens ? "true" : "false")
              .on("click", set({ lens: id }))
              .children(
                label + (id === "evidence" ? " · " + pinsFor(m, s).length : ""),
              ),
          ),
        ),
      h.div
        .class("ip-panel")
        .children(
          lens === "signals"
            ? finder(h, s, actions)
            : lens === "checks"
              ? checks(h, m, s)
              : lens === "evidence"
                ? trail(h, m, s)
                : changes(h, s, actions),
        ),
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
            " device series · Generated ten-second aggregates and representative messages alongside retained submissions."
          : " · Retained submissions.") +
        " Counts cover both cohorts and the full window.",
    ),
  );
}
