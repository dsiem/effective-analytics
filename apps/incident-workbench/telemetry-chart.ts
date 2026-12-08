import { card, panelHeader, type H } from "@dsiem/workbench-ui";
import { metrics, units, type telemetry } from "./domain";
import type { Msg } from "./model";
import "./telemetry-chart.css";

const stamp = (at: number) =>
  new Date(at).toISOString().slice(5, 23).replace("T", " ");
const percent = (fraction: number) => 100 * fraction + "%";
const colors = [
  "var(--tc-metric)",
  "var(--tc-log)",
  "var(--wb-warning)",
  "var(--wb-danger)",
  "var(--wb-success)",
  "var(--wb-secondary)",
];

export function timeline(
  h: H<Msg>,
  events: ReturnType<typeof telemetry>,
  start: number,
  end: number,
  opened: number | undefined,
  mode: string,
  change: (mode: string) => Msg,
  zoom: (start: number, end: number) => Msg,
) {
  // Partition inclusive millisecond ranges so adjacent zooms never share a sample.
  const span = Math.max(1, end - start + 1);
  const count = Math.max(1, Math.min(30, Math.floor(span / 2)));
  const boundary = (i: number) => start + Math.ceil((i * span) / count);
  const index = (at: number) => Math.floor(((at - start) * count) / span);
  const position = (at: number) =>
    span === 1 ? 0.5 : (at - start) / (span - 1);
  const bins = Array.from({ length: count }, () => ({ logs: 0, metrics: 0 }));
  const readings = events.flatMap(({ at, observation: { device, signal } }) => {
    const bin = bins[index(at)];
    if (!bin) return [];
    if (signal.kind === "log") {
      bin.logs++;
      return [];
    }
    bin.metrics++;
    return [{ at, device, ...signal }];
  });
  const available = metrics.filter((m) => readings.some((r) => r.metric === m));
  const metric = available.find((m) => m === mode);
  const points = readings.filter((r) => r.metric === metric);
  const devices = [...new Set(points.map((p) => p.device))].sort();
  const byDevice = devices.length <= colors.length;
  const marker =
    opened !== undefined && opened >= start && opened <= end
      ? opened
      : undefined;
  const peak = Math.max(1, ...bins.map((b) => b.logs + b.metrics));
  const maximum = Math.max(0, ...points.map((p) => p.value));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, maximum / 4)));
  const step = metric
    ? metric === "Latency"
      ? Math.max(1, Math.ceil(maximum / 4 / magnitude)) * magnitude
      : 25
    : Math.ceil(peak / 4);
  const ticks = metric ? 4 : Math.ceil(peak / step);
  const max = ticks * step;
  const tickTime = (at: number) =>
    span >= 2 * 86400000
      ? stamp(at).slice(0, 5)
      : stamp(at).slice(6, span < 5000 ? 18 : span < 300000 ? 14 : 11);
  const key = (label: string, color: string) =>
    h.span.children(h.i.style({ background: color }), label);
  const target = (i: number, label: string) => {
    const button = h.button
      .attrs({
        type: "button",
        "aria-label": count > 1 ? "Zoom to " + label : label,
        "aria-disabled": count > 1 ? "false" : "true",
      })
      .class("tc-target", i >= count / 2 && "tc-right");
    return count > 1
      ? button.on("click", zoom(boundary(i), boundary(i + 1) - 1))
      : button;
  };
  const tip = (label: string) =>
    h.span.class("tc-tip").attr("aria-hidden", "true").children(label);
  return card(
    h,
    [
      panelHeader(h, {
        title: "Signal timeline",
        ...(metric
          ? {
              description:
                metric +
                " · Peak " +
                maximum.toLocaleString() +
                units[metric] +
                " across " +
                points.length +
                " reading" +
                (points.length === 1 ? "" : "s"),
            }
          : {}),
        actions: [
          h.div
            .class("wb-segments")
            .attrs({ role: "group", "aria-label": "Timeline measure" })
            .children(
              ["", ...available].map((m) =>
                h.button
                  .class("wb-segment")
                  .attrs({
                    type: "button",
                    "aria-pressed": (metric ?? "") === m ? "true" : "false",
                  })
                  .on("click", change(m))
                  .children(m || "Volume"),
              ),
            ),
        ],
      }),
      events.length === 0
        ? h.p
            .class("tc-empty")
            .children("No observations to plot in this window.")
        : h.div.class("tc-body").children(
            h.div
              .class("tc-legend")
              .children(
                metric
                  ? byDevice
                    ? devices.map((device, i) => key(device, colors[i]!))
                    : key(metric + " · all devices", colors[0]!)
                  : [
                      key("Metrics", "var(--tc-metric)"),
                      key("Logs", "var(--tc-log)"),
                    ],
                marker !== undefined &&
                  h.span
                    .class("tc-opened")
                    .children("Incident opened · " + tickTime(marker)),
                h.span
                  .class("tc-hint")
                  .children(
                    count > 1
                      ? "Select a " +
                          (metric ? "reading" : "bar") +
                          " to zoom · UTC"
                      : "UTC",
                  ),
              ),
            h.div.class("tc-plot").children(
              Array.from({ length: ticks + 1 }, (_, i) =>
                h.div
                  .class("tc-grid")
                  .style({ bottom: percent(i / ticks) })
                  .children(
                    h.span.children(
                      (i * step).toLocaleString() +
                        (metric ? units[metric] : ""),
                    ),
                  ),
              ),
              metric
                ? points.map(({ at, device, value }) => {
                    const label =
                      stamp(at) +
                      " UTC · " +
                      device +
                      " · " +
                      value +
                      units[metric];
                    return target(index(at), label)
                      .class("tc-point")
                      .style({
                        left: percent(position(at)),
                        bottom: percent(value / max),
                        color: colors[byDevice ? devices.indexOf(device) : 0]!,
                      })
                      .children(tip(label));
                  })
                : bins.map(({ logs, metrics }, i) => {
                    if (!logs && !metrics) return h.span.class("tc-gap");
                    const label =
                      stamp(boundary(i)) +
                      " – " +
                      stamp(boundary(i + 1) - 1) +
                      " UTC · Metrics " +
                      metrics +
                      " · Logs " +
                      logs;
                    return target(i, label)
                      .class("tc-bin")
                      .children(
                        logs > 0 &&
                          h.span
                            .class("tc-log")
                            .style({ height: percent(logs / max) }),
                        metrics > 0 &&
                          h.span
                            .class("tc-metric")
                            .style({ height: percent(metrics / max) }),
                        tip(label),
                      );
                  }),
              marker !== undefined &&
                h.span
                  .class("tc-marker")
                  .style({ left: percent(position(marker)) }),
            ),
            h.div
              .class("tc-times")
              .children(
                (span === 1 ? [0] : [0, 0.25, 0.5, 0.75, 1]).map((f) =>
                  h.span
                    .attr(
                      "title",
                      stamp(start + Math.round(f * (span - 1))) + " UTC",
                    )
                    .children(tickTime(start + Math.round(f * (span - 1)))),
                ),
              ),
          ),
    ],
    "tc-card",
  );
}
