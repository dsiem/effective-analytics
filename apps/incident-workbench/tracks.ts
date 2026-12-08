import { Effect, Queue, Stream } from "effect";
import { Mount } from "effect/ui";
import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Msg } from "./model";
import type { Study, Actions } from "./study";
import { logFilters } from "./log-filters";
import { symptom } from "./comparison";
import "./tracks.css";

const percent = (n: number) => n * 100 + "%";
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const format = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en", { notation: "compact" });
const clock = (at: number) => new Date(at).toISOString().slice(11, 19);
const stamp = (at: number) => new Date(at).toISOString().replace("T", " ");
const duration = (ms: number) =>
  ms % 60000 === 0 ? ms / 60000 + " min" : ms / 1000 + " s";

type Gesture = { cursor: number } | { left: number; right: number };

// Preview locally during the drag. Only the completed gesture changes navigation.
const Brush = Mount.makeStream(
  "InvestigationBrush",
  {},
  (plot: HTMLDivElement) =>
    Stream.callback<Gesture>((queue) =>
      Effect.gen(function* () {
        const abort = new AbortController();
        const options = { signal: abort.signal };
        yield* Effect.addFinalizer(() => Effect.sync(() => abort.abort()));
        const fraction = (e: PointerEvent) => {
          const box = plot.getBoundingClientRect();
          return clamp((e.clientX - box.left) / box.width);
        };
        let drag: { id: number; x: number; left: number } | undefined;
        plot.addEventListener(
          "pointerdown",
          (e) => {
            if (!e.isPrimary || e.button !== 0) return;
            plot.setPointerCapture(e.pointerId);
            drag = { id: e.pointerId, x: e.clientX, left: fraction(e) };
          },
          options,
        );
        plot.addEventListener(
          "pointermove",
          (e) => {
            if (drag?.id !== e.pointerId) return;
            const x = fraction(e);
            plot.style.setProperty("--left", percent(Math.min(x, drag.left)));
            plot.style.setProperty("--width", percent(Math.abs(x - drag.left)));
          },
          options,
        );
        plot.addEventListener(
          "pointerup",
          (e) => {
            if (drag?.id !== e.pointerId) return;
            const x = fraction(e);
            Queue.offerUnsafe(
              queue,
              Math.abs(drag.x - e.clientX) < 5
                ? { cursor: x }
                : {
                    left: Math.min(drag.left, x),
                    right: Math.max(drag.left, x),
                  },
            );
          },
          options,
        );
        plot.addEventListener(
          "lostpointercapture",
          () => {
            drag = undefined;
            plot.style.removeProperty("--width");
          },
          options,
        );
      }),
    ),
);

type Bin = { sum: number; n: number };
const mean = (b: Bin | undefined) => (b?.n ? b.sum / b.n : undefined);

function series(
  readings: Study["readings"],
  tracks: readonly string[],
  start: number,
  end: number,
  step: number,
  count: number,
) {
  const values = new Map(
    tracks.map((name) => [
      name,
      Array.from({ length: count }, () => ({ sum: 0, n: 0 })),
    ]),
  );
  for (const r of readings) {
    if (r.at < start || r.at >= end) continue;
    const bin = values.get(r.metric)?.[Math.floor((r.at - start) / step)];
    if (bin) {
      bin.sum += r.value;
      bin.n++;
    }
  }
  return (name: string) => values.get(name) ?? [];
}

const height = (value: number, top: number) => 47 - (40 * value) / top;
function line(
  h: H<Msg>,
  bins: Bin[],
  top: number,
  x: (i: number) => number,
  peer: boolean,
) {
  let path = "",
    fill = "",
    points = "";
  for (const [i, bin] of bins.entries()) {
    const value = mean(bin);
    if (value === undefined) continue;
    const left = x(i).toFixed(2),
      y = height(value, top).toFixed(2);
    const connected = bins[i - 1]?.n;
    const last = !bins[i + 1]?.n;
    if (!connected && last) {
      points += "M" + left + " " + y + "h0";
      continue;
    }
    path += (connected ? "L" : "M") + left + " " + y;
    if (!peer) {
      fill += connected ? "L" + left + " " + y : "M" + left + " 52V" + y;
      if (last) fill += "V52Z";
    }
  }
  return [
    !peer && h.path.class("tr-fill").attr("d", fill),
    h.path
      .class("tr-line", peer && "tr-peer")
      .attrs({ d: path, "vector-effect": "non-scaling-stroke" }),
    points !== "" &&
      h.path
        .class("tr-line tr-samples", peer && "tr-peer")
        .attrs({ d: points, "vector-effect": "non-scaling-stroke" }),
  ];
}

export function tracks(h: H<Msg>, s: Study, a: Actions) {
  const start = s.zoom ? s.from : s.start;
  const end = s.zoom ? s.to : s.end;
  const span = Math.max(1, end - start);
  const step = s.synthetic
    ? 10000
    : ([
        1000, 5000, 10000, 30000, 60000, 300000, 900000, 3600000, 21600000,
        86400000,
      ].find((n) => span <= 120 * n) ?? Math.ceil(span / 120));
  const count = Math.ceil(span / step);
  const time = (i: number) => start + i * step;
  const fraction = (at: number) => clamp((at - start) / span);
  const x = (i: number) => 1000 * fraction(time(i));
  const index = (at: number) =>
    Math.max(0, Math.min(count - 1, Math.floor((at - start) / step)));
  const cursor = index(s.cursor);
  const sample = time(cursor);
  const compare = s.compare && s.peers.length > 0;
  const primary = series(s.readings, s.tracks, start, end, step, count);
  const peers = series(
    compare ? s.peers : [],
    s.tracks,
    start,
    end,
    step,
    count,
  );
  const all = Array<number>(count).fill(0);
  const filters = logFilters(s.filters);
  const matches = Array<number>(count).fill(0);
  const pattern = Array<number>(count).fill(0);
  for (const log of s.logs) {
    if (log.at < start || log.at >= end) continue;
    const i = index(log.at);
    all[i] = all[i]! + log.count;
    if (!filters.matches(log)) continue;
    matches[i] = matches[i]! + log.count;
    if (log.pattern === s.pattern) pattern[i] = pattern[i]! + log.count;
  }
  const timeLabel =
    span >= 86400000 ? (at: number) => stamp(at).slice(5, 16) : clock;
  const interval =
    timeLabel(sample) + "–" + timeLabel(Math.min(end, sample + step)) + " UTC";
  const evidence = [
    "Interval " +
      stamp(sample) +
      " to " +
      stamp(Math.min(end, sample + step)) +
      " (end excluded). Metric values are means of recorded samples.",
  ];
  function label(name: string, detail: string, value: string, other = "") {
    return h.div
      .class("tr-label")
      .children(
        h.strong.children(name),
        h.small.children(detail),
        h.span.children(
          value,
          other && h.span.class("tr-other").children(" / " + other),
        ),
      );
  }
  const svg = () =>
    h.svg.attrs({
      viewBox: "0 0 1000 52",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
    });
  const previews = all.map((_, i) => [timeLabel(time(i)) + " UTC"]);
  const metrics = s.tracks.map((name) => {
    const unit = s.signals.find((d) => d.name === name)?.unit ?? "";
    const left = primary(name),
      right = peers(name);
    const peak = Math.max(
      0,
      ...left.map((b) => mean(b) ?? 0),
      ...right.map((b) => mean(b) ?? 0),
    );
    const top = unit === "%" && peak <= 100 ? 100 : peak || 1;
    const value = (bin: Bin | undefined) => {
      const v = mean(bin);
      return v === undefined
        ? "No sample"
        : format.format(v) + (unit === "%" ? "" : " ") + unit;
    };
    previews.forEach((lines, i) =>
      lines.push(
        name +
          "   " +
          value(left[i]) +
          (compare ? "  /  " + value(right[i]) : ""),
      ),
    );
    const reading = mean(left[cursor]!);
    const selected = value(left[cursor]),
      control = value(right[cursor]);
    evidence.push(
      name +
        " · " +
        selected +
        " (" +
        (left[cursor]?.n ?? 0) +
        " samples)" +
        (compare
          ? " · peers " + control + " (" + (right[cursor]?.n ?? 0) + " samples)"
          : ""),
    );
    return h.div.class("tr-lane").children(
      label(
        name,
        "Mean · 0–" + format.format(top) + " " + unit,
        selected,
        compare ? control : "",
      ),
      reading !== undefined &&
        h.span.class("tr-point").style({
          left: "calc((100% - var(--label-width)) * " + fraction(sample) + ")",
          top: percent(height(reading, top) / 52),
        }),
      svg().children(
        line(h, left, top, x, false),
        compare && line(h, right, top, x, true),
      ),
    );
  });
  const density = (name: string, counts: number[], highlight: boolean) => {
    const peak = Math.max(0, ...counts);
    const current = counts[cursor] ?? 0;
    previews.forEach((lines, i) =>
      lines.push(name + "   " + (counts[i] ?? 0).toLocaleString()),
    );
    evidence.push(name + " · " + current.toLocaleString() + " recorded events");
    const bars = counts
      .map((n, i) => {
        if (!n) return "";
        const width = (x(i + 1) - x(i)) * 0.91;
        const height = Math.max(2, (46 * n) / peak);
        return "M" + x(i) + " 49v-" + height + "h" + width + "v" + height + "Z";
      })
      .join("");
    return h.div
      .class("tr-lane", "tr-logs", highlight && "tr-pattern")
      .children(
        label(
          name,
          "Peak " + compact.format(peak) + " / " + duration(step),
          current.toLocaleString() + " events",
        ),
        svg().children(h.path.attr("d", bars)),
      );
  };
  const logs = density("All logs", all, false);
  const filtered = filters.active && density("Matching logs", matches, true);
  const selected = s.pattern && density(s.pattern, pattern, true);
  const band = (name: string, left: number, right: number) =>
    right > start &&
    left < end &&
    right > left &&
    h.span.class("tr-band", "tr-" + name).style({
      left: percent(fraction(left)),
      width: percent(fraction(right) - fraction(left)),
    });
  const marker =
    s.opened !== undefined && s.opened >= start && s.opened < end
      ? s.opened
      : undefined;
  const inspect = (i: number) => a.set({ cursor: String(time(i)) });
  function gesture(g: Gesture) {
    if ("cursor" in g) return inspect(index(start + span * g.cursor));
    const from = time(index(start + span * g.left));
    const to = Math.min(end, time(Math.ceil((g.right * span) / step)));
    return a.set({ from: String(from), to: String(to), cursor: String(from) });
  }
  return h.section
    .class("wb-card", "tr-card")
    .attrs({
      "aria-label": "Shared timeline",
      id: "study-timeline",
      tabindex: "-1",
    })
    .children(
      h.div.class("tr-tools").children(
        s.opened === undefined ? symptom(h, s) : h.h2.children("Signals"),
        h.div.class("iw-spacer"),
        button(h, {
          label: h.span
            .class("ip-action")
            .children(
              icon(h, "layers"),
              "Choose signals · " + s.tracks.length + " / 10",
            ),
          onClick: a.set({ lens: "signals" }, "finder"),
        }),
        s.peers.length > 0 &&
          h.label.class("wb-btn", "wb-btn-ghost").children(
            h.input
              .attr("type", "checkbox")
              .checked(compare)
              .on("change", a.set({ compare: compare ? "0" : "1" })),
            "Compare peers",
          ),
        button(h, {
          label: h.span
            .class("ip-action")
            .children(
              icon(h, s.zoom ? "minimize-2" : "maximize-2"),
              s.zoom ? "Full window" : "Zoom to focus",
            ),
          onClick: a.set({ zoom: s.zoom ? "0" : "1" }),
        }),
      ),
      h.div
        .class("tr-legend")
        .children(
          h.span
            .class("tr-key")
            .children(
              "Selected devices" + (compare ? " (" + s.deviceCount + ")" : ""),
            ),
          compare &&
            h.span
              .class("tr-key", "tr-other")
              .children("Peers (" + s.peerCount + ")"),
          h.span.class("tr-chip", "tr-baseline").children("Baseline"),
          s.contextFrom < s.from &&
            h.span.class("tr-chip", "tr-context").children("Context"),
          h.span
            .class("tr-chip", "tr-focus")
            .children("Focus " + timeLabel(s.from) + "–" + timeLabel(s.to)),
          marker !== undefined &&
            h.span.class("tr-open-key").children("Opened " + timeLabel(marker)),
        ),
      filters.active &&
        h.p.class("tr-filter").children("Matching logs · " + filters.labels),
      h.div.class("tr-board").children(
        h.div
          .class("tr-bg")
          .attr("aria-hidden", "true")
          .children(
            band("baseline", s.baselineFrom, s.baselineTo),
            band("context", s.contextFrom, s.from),
            band("focus", s.from, s.to),
          ),
        metrics,
        logs,
        filtered,
        selected,
        h.div
          .class("tr-brush")
          .onMount(Brush().pipe(Mount.map(gesture)))
          .children(
            previews.map((lines, i) =>
              h.span
                .class("tr-probe", i >= count / 2 && "tr-flip")
                .attrs({
                  "aria-hidden": "true",
                  "data-preview": lines.join("\n"),
                })
                .style({
                  left: percent(x(i) / 1000),
                  width: percent((x(i + 1) - x(i)) / 1000),
                }),
            ),
            marker !== undefined &&
              h.span
                .class("tr-open")
                .style({ left: percent(fraction(marker)) }),
            h.span
              .class("tr-cursor")
              .style({ left: percent(fraction(sample)) }),
          ),
      ),
      h.div
        .class("tr-axis")
        .children(
          [0, 0.25, 0.5, 0.75, 1].map((f) =>
            h.span.children(timeLabel(start + span * f)),
          ),
        ),
      h.div.class("tr-tools", "tr-inspect").children(
        h.span.children("Inspect sample"),
        h.input
          .attrs({
            type: "range",
            min: "0",
            max: String(count - 1),
            step: "1",
            "aria-label": "Inspect sample",
            "aria-valuetext": interval,
          })
          .value(String(cursor))
          .on("input", (e) => inspect(Number(e.value))),
        h.span.children(interval),
        button(h, {
          label: h.span
            .class("ip-action")
            .children(icon(h, "pin"), "Pin readings"),
          variant: "primary",
          onClick: a.pin(
            "Readings at " + timeLabel(sample) + " UTC",
            evidence.join("\n"),
          ),
        }),
      ),
      h.p
        .class("tr-help")
        .children(
          "Drag to focus. Select a point or use the slider to inspect a " +
            duration(step) +
            " interval. Gaps indicate missing readings.",
        ),
    );
}
