import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Msg } from "./model";
import { select, options } from "./ui";
import { stats, type Investigation, type Actions } from "./study";

const suggestions = new Map([
  [
    "Pool wait",
    "Check whether clients waited for a connection before uploads slowed.",
  ],
  ["Pool limit", "Look for a capacity change before the selected symptom."],
  [
    "Upstream latency",
    "Separate time spent at the collector from client-side waiting.",
  ],
  ["Retries", "See whether retry traffic rose before CPU pressure."],
  ["Timeouts", "Compare deadline failures with latency and recovery."],
  ["Temperature", "Inspect a sampling gap and check for thermal pressure."],
]);
const fmt = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
export function finder(h: H<Msg>, s: Investigation, a: Actions) {
  const f = s.filters;
  const terms = (f.signalSearch ?? "").toLowerCase().trim().split(/\s+/);
  const families = [...new Set(s.signals.map((m) => m.family))].sort();
  const candidates = s.signals
    .filter((m) => {
      const text = [
        m.name,
        m.key,
        m.description,
        m.family,
        m.unit,
        suggestions.get(m.name),
      ]
        .join(" ")
        .toLowerCase();
      return (
        (!f.family || m.family === f.family) &&
        terms.every((t) => text.includes(t)) &&
        (f.catalog === "selected"
          ? s.tracks.includes(m.name)
          : f.catalog === "suggested"
            ? suggestions.has(m.name)
            : true)
      );
    })
    .sort(
      (a, b) =>
        (suggestions.has(a.name) ? 0 : 1) - (suggestions.has(b.name) ? 0 : 1),
    );
  const size = 8,
    page = Math.max(
      0,
      Math.min(
        Math.floor(Number(f.signalPage) || 0),
        Math.ceil(candidates.length / size) - 1,
      ),
    );
  const toggle = (name: string) =>
    a.set({
      tracks: (s.tracks.includes(name)
        ? s.tracks.filter((t) => t !== name)
        : [...s.tracks, name]
      ).join(","),
    });
  const patch = (p: Record<string, string>) => a.set({ signalPage: "0", ...p });
  return h.section.class("ip-stack").children(
    h.div.class("ip-row").children(
      h.h2.children("Choose timeline signals"),
      h.div.class("iw-spacer"),
      button(h, {
        label: "View timeline · " + s.tracks.length + " signals",
        variant: "primary",
        onClick: a.set({ lens: "timeline" }, "panel"),
      }),
    ),
    h.p.children(
      s.signals.length +
        " metric families · " +
        s.deviceCount +
        " selected devices · " +
        s.tracks.length +
        " of 10 tracks. Previews show ten-second means over the full window.",
    ),
    h.div.class("ip-row").children(
      s.tracks.map((name) =>
        button(h, {
          label: name + " ×",
          onClick: toggle(name),
        }),
      ),
    ),
    h.div.class("ip-row").children(
      h.input
        .class("wb-input", "ip-search")
        .attr("type", "search")
        .attr("aria-label", "Search signals")
        .attr("id", "study-finder")
        .attr("placeholder", "Search names, keys, units or descriptions")
        .value(f.signalSearch ?? "")
        .on("input", (e) => patch({ signalSearch: e.value })),
      searchSelect(
        h,
        "Signal family",
        f.family ?? "",
        [["", "All families"], ...options(families)],
        (family) => patch({ family }),
        { search: "families" },
      ),
      select(
        h,
        "Catalog view",
        f.catalog ?? "",
        [
          ["", "Full catalog"],
          ["suggested", "Suggested"],
          ["selected", "Selected"],
        ],
        (catalog) => patch({ catalog }),
      ),
    ),
    s.tracks.length === 10 && h.p.children("Remove a track to add another."),
    !candidates.length &&
      h.p.children("No matching signals. Try a broader search or family."),
    candidates.slice(page * size, (page + 1) * size).map((m) => {
      const selected = s.tracks.includes(m.name);
      const series = s.series(m.name);
      const rows = series.filter((r) => s.cohort(r.device));
      const data = stats(rows, m.name, s.start, s.end);
      const focus = stats(rows, m.name, s.from, s.to);
      const path = data?.points
        .map((p, i) => {
          const x = ((p.at - s.start) * 160) / (s.end - s.start),
            y = 38 - (34 * p.value) / Math.max(data.max, 0.001);
          return (
            (i && p.at - data.points[i - 1]!.at <= 10000 ? "L" : "M") +
            x +
            "," +
            y +
            "h0"
          );
        })
        .join("");
      return h.article
        .key(m.name)
        .class("ip-signal")
        .children(
          h.div.children(
            h.h3.children(m.name + " · " + m.unit),
            h.code.children(m.key),
            h.p.children(suggestions.get(m.name) ?? m.description),
            button(h, {
              label:
                f.series === m.name
                  ? "Hide device series"
                  : "Browse device series",
              variant: "ghost",
              onClick: a.set({
                series: f.series === m.name ? "" : m.name,
                deviceSearch: "",
                seriesPage: "0",
              }),
            }),
          ),
          h.div.children(
            path &&
              h.svg
                .attrs({ viewBox: "0 0 160 42", "aria-hidden": "true" })
                .children(
                  h.path.attrs({
                    d: path,
                    stroke: "currentColor",
                    fill: "none",
                    "stroke-width": "2",
                    "stroke-linecap": "round",
                  }),
                ),
            h.small.children(
              focus
                ? "Focus " +
                    fmt(focus.min) +
                    "–" +
                    fmt(focus.max) +
                    " " +
                    m.unit
                : "No focus samples",
            ),
          ),
          button(h, {
            label: (selected ? "Remove " : "Add ") + m.name,
            disabled: !selected && s.tracks.length >= 10,
            onClick: toggle(m.name),
          }),
          f.series === m.name && deviceSeries(h, s, a, m.name, m.unit, series),
        );
    }),
    h.div.class("ip-row").children(
      h.span.children(candidates.length + " matches"),
      button(h, {
        label: "Previous signals",
        disabled: !page,
        onClick: a.set({ signalPage: String(page - 1) }),
      }),
      button(h, {
        label: "Next signals",
        disabled: (page + 1) * size >= candidates.length,
        onClick: a.set({ signalPage: String(page + 1) }),
      }),
    ),
  );
}

function deviceSeries(
  h: H<Msg>,
  s: Investigation,
  a: Actions,
  name: string,
  unit: string,
  series: Investigation["readings"],
) {
  const query = s.filters.deviceSearch ?? "";
  const rows = Array.from(
    Map.groupBy(series, (r) => r.device),
    ([device, samples]) => ({
      device,
      version: samples[0]!.version,
      peak: stats(samples, name, s.from, s.to)?.max,
    }),
  )
    .filter((d) =>
      (d.device + " " + d.version)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        (b.peak ?? -1) - (a.peak ?? -1) || a.device.localeCompare(b.device),
    );
  const size = 8,
    page = Math.max(
      0,
      Math.min(
        Math.floor(Number(s.filters.seriesPage) || 0),
        Math.ceil(rows.length / size) - 1,
      ),
    );
  const selected = s.tracks.includes(name);
  return h.div.class("ip-series", "ip-stack").children(
    h.strong.children(name + " across devices · " + rows.length + " matches"),
    h.small.children(
      "Includes other cohorts within the version filter. Choosing a series focuses the entire investigation on that device.",
    ),
    h.input
      .class("wb-input", "ip-search")
      .attr("type", "search")
      .attr("aria-label", "Find device series")
      .attr("placeholder", "Device ID or version")
      .value(query)
      .on("input", (e) => a.set({ deviceSearch: e.value, seriesPage: "0" })),
    rows.slice(page * size, (page + 1) * size).map((d) =>
      h.div.class("ip-row").children(
        h.strong.children(d.device),
        h.small.children(d.version),
        h.div.class("iw-spacer"),
        d.peak === undefined
          ? "No focus samples"
          : "Peak " + fmt(d.peak) + " " + unit,
        button(h, {
          label: "Focus device",
          disabled: !selected && s.tracks.length === 10,
          onClick: a.set({
            scope: "device",
            device: d.device,
            tracks: (selected ? s.tracks : [...s.tracks, name]).join(","),
            series: "",
          }),
        }),
      ),
    ),
    rows.length > size &&
      h.div.class("ip-row").children(
        button(h, {
          label: "Previous devices",
          disabled: page === 0,
          onClick: a.set({ seriesPage: String(page - 1) }),
        }),
        button(h, {
          label: "Next devices",
          disabled: (page + 1) * size >= rows.length,
          onClick: a.set({ seriesPage: String(page + 1) }),
        }),
      ),
  );
}
