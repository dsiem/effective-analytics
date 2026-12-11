import type { H } from "./primitives.js";
import { formatReading } from "./format.js";

export interface MetricComparison {
  readonly current: number;
  readonly reference: number;
  readonly referenceLabel: string;
  readonly better: "higher" | "lower" | "neutral";
  readonly formatValue?: (value: number) => string;
}

export function comparisonValue(comparison: MetricComparison, value: number) {
  return (comparison.formatValue ?? formatReading)(value);
}

export function metricChange<M>(h: H<M>, comparison: MetricComparison) {
  const { current, reference, referenceLabel, better } = comparison;
  const delta = current - reference;
  const amount = comparisonValue(comparison, Math.abs(delta));
  const signed = delta === 0 ? amount : (delta > 0 ? "+" : "−") + amount;
  let meaning = "";
  if (delta === 0) meaning = "Equal";
  else if (better !== "neutral") {
    meaning = delta > 0 === (better === "higher") ? "Favorable" : "Unfavorable";
  }
  return h.span
    .class("wb-metric-change")
    .attr("data-change", meaning.toLowerCase() || undefined)
    .attr(
      "title",
      `${referenceLabel}: ${comparisonValue(comparison, reference)}`,
    )
    .children(signed, ...(meaning ? [h.small.children(" " + meaning)] : []));
}
