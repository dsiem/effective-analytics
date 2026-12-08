import type { H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Msg } from "./model";
import { stats, type Actions, type Study } from "./study";

const number = new Intl.NumberFormat("en", { maximumSignificantDigits: 4 });
export function compareMetric(s: Study, name: string) {
  const unit = s.signals.find((signal) => signal.name === name)?.unit ?? "";
  const baseline = stats(s.readings, name, s.baselineFrom, s.baselineTo)?.mean;
  const samples = stats(s.readings, name, s.from, s.to);
  const focus = samples?.mean;
  const last = samples?.points.at(-1);
  const value = (n: number | undefined) =>
    n === undefined
      ? "No samples"
      : number.format(n) + (unit === "%" ? "" : " ") + unit;
  const change =
    baseline !== undefined && focus !== undefined && baseline > 0
      ? new Intl.NumberFormat("en", {
          style: "percent",
          signDisplay: "exceptZero",
          maximumFractionDigits: 1,
        }).format((focus - baseline) / baseline)
      : "—";
  return {
    name,
    baseline: value(baseline),
    focus: value(focus),
    latest: last && { at: last.at, value: value(last.value) },
    change,
    peers: value(stats(s.peers, name, s.from, s.to)?.mean),
    sampled: baseline !== undefined || focus !== undefined,
  };
}

export function symptom(h: H<Msg>, s: Study) {
  if (!s.anchor) return h.h2.children("Signal timeline");
  const metric = compareMetric(s, s.anchor);
  return h.div
    .class("ip-symptom")
    .children(
      h.h2.children(s.anchor + " · " + metric.focus),
      h.small.children("Focus mean · " + metric.baseline + " in baseline"),
      metric.change !== "—" && h.strong.children(metric.change),
    );
}

export function comparisons(h: H<Msg>, s: Study, a: Actions) {
  const rows = s.tracks.map((name) => compareMetric(s, name));
  const evidence = rows
    .map((r) =>
      [
        r.name,
        "Baseline " + r.baseline,
        "Focus " + r.focus,
        r.change !== "—" ? r.change : "",
        s.peerCount
          ? "Other devices in focus (" + s.peerCount + ") " + r.peers
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
  return h.section.class("ip-stack", "ip-comparison").children(
    h.div.class("ip-row").children(
      h.h2.children("Compare signals"),
      h.div.class("iw-spacer"),
      button(h, {
        label: "Choose signals",
        onClick: a.set({ lens: "signals" }, "finder"),
      }),
      button(h, {
        label: h.span
          .class("ip-action")
          .children(icon(h, "pin"), "Pin comparison"),
        variant: "primary",
        disabled: !rows.some((r) => r.sampled),
        onClick: a.pin("Signal comparison · ten-second means", evidence),
      }),
    ),
    rows.length
      ? [
          h.small.children(
            "Each value averages the available ten-second means. Change is relative to a positive baseline. Log filters do not affect these readings.",
          ),
          s.baselineTo > s.from &&
            h.p
              .class("ip-warning")
              .children(
                "The baseline does not end before focus. Edit the intervals for a before-and-after comparison.",
              ),
          h.div
            .class("ip-table-wrap")
            .children(
              h.table
                .attr("aria-label", "Signal comparison")
                .children(
                  h.thead.children(
                    h.tr.children(
                      [
                        "Signal",
                        "Baseline",
                        "Focus",
                        "Change",
                        ...(s.peerCount
                          ? ["Other devices in focus (" + s.peerCount + ")"]
                          : []),
                      ].map((label) =>
                        h.th.attr("scope", "col").children(label),
                      ),
                    ),
                  ),
                  h.tbody.children(
                    rows.map((r) =>
                      h.tr.children(
                        h.th.attr("scope", "row").children(r.name),
                        h.td
                          .attr("data-label", "Baseline")
                          .children(r.baseline),
                        h.td.attr("data-label", "Focus").children(r.focus),
                        h.td.attr("data-label", "Change").children(r.change),
                        s.peerCount > 0 &&
                          h.td
                            .attr(
                              "data-label",
                              "Other devices (" + s.peerCount + ")",
                            )
                            .children(r.peers),
                      ),
                    ),
                  ),
                ),
            ),
        ]
      : h.p.children(
          s.signals.length
            ? "Choose signals to compare across intervals."
            : "No metrics were submitted in this window. Inspect log changes or open submitted observations.",
        ),
  );
}
