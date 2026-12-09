import type { H } from "@dsiem/workbench-ui";
import { units, type Incident } from "./domain";
import type { Msg } from "./model";
import { compareMetric } from "./comparison";
import { clock, stamp, type Investigation } from "./study";

export function incidentBrief(h: H<Msg>, i: Incident, s: Investigation) {
  const opening = i.openingMetric;
  const metric = s.anchor ? compareMetric(s, s.anchor) : undefined;
  const delta =
    opening && opening.previous > 0
      ? new Intl.NumberFormat("en", {
          style: "percent",
          signDisplay: "exceptZero",
          maximumFractionDigits: 1,
        }).format((opening.value - opening.previous) / opening.previous)
      : "";
  const reading = (value: string, change: string) =>
    h.div
      .class("ib-value")
      .children(value, change && change !== "—" && h.span.children(change));
  return h.section
    .class("ib-summary")
    .attr("aria-label", "Incident summary")
    .children(
      h.div.children(
        h.small.children(
          opening
            ? opening.metric + " at opening · " + (i.device || "Unknown device")
            : i.ruleId
              ? "Opening evidence"
              : "Incident report",
        ),
        opening
          ? [
              reading(opening.value + units[opening.metric], delta),
              h.small.children(
                "Previous reading " + opening.previous + units[opening.metric],
              ),
            ]
          : h.p.class("ib-excerpt").children(i.description || i.title),
      ),
      metric &&
        h.div.children(
          h.small.children(
            metric.name +
              " mean · " +
              s.deviceCount +
              (s.deviceCount === 1 ? " selected device" : " selected devices"),
          ),
          reading(metric.focus, metric.change),
          h.small.children("Baseline mean · " + metric.baseline),
        ),
      metric &&
        h.div.children(
          h.small.children("Last sampled interval in focus"),
          reading(metric.latest?.value ?? "No samples", ""),
          metric.latest &&
            h.small.children("10 s mean · " + clock(metric.latest.at) + " UTC"),
        ),
      metric &&
        s.peerCount > 0 &&
        h.div.children(
          h.small.children(
            metric.name + " · " + s.peerCount + " other devices",
          ),
          reading(metric.peers, ""),
          h.small.children("Peer mean over the same focus"),
        ),
      !metric &&
        h.div.children(
          h.small.children("Opened"),
          h.p.children(stamp(i.created) + " UTC"),
          h.small.children(i.device || "No device specified"),
        ),
    );
}

export function incidentMetricReading(
  h: H<Msg>,
  signal: NonNullable<Incident["openingMetric"]>,
) {
  const { metric, value, previous } = signal;
  const max = Math.max(value, previous, 1);
  const delta = previous ? (value - previous) / previous : null;
  return h.div.class("iw-reading").children(
    h.div.class("iw-line").children(
      h.strong.children(metric),
      delta !== null &&
        h.span.children(
          new Intl.NumberFormat(undefined, {
            style: "percent",
            maximumFractionDigits: 1,
            signDisplay: "exceptZero",
          }).format(delta) + " from previous",
        ),
    ),
    (
      [
        ["At opening", value],
        ["Previous", previous],
      ] as const
    ).map(([label, n]) =>
      h.div.class("iw-measure").children(
        h.span.children(label),
        h.span
          .class("iw-track")
          .attr("aria-hidden", "true")
          .children(h.span.style({ width: (100 * n) / max + "%" })),
        h.strong.children(n + units[metric]),
      ),
    ),
  );
}
