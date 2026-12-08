import { Record, Schema } from "effect";
import { clock, rise, stats, within, type Investigation } from "./study";

const definitions = {
  pool: {
    title: "Did a smaller connection pool delay uploads?",
    metrics: ["Pool limit", "Pool wait", "Latency"],
    next: "Check the configuration diff and compare recovery after the limit was restored.",
  },
  upstream: {
    title: "Did the collector slow down first?",
    metrics: ["Upstream latency", "Latency", "Pool wait"],
    next: "Inspect collector saturation and route-specific tails. A stable mean can hide slow requests.",
  },
  cpu: {
    title: "Did CPU pressure start the spike?",
    metrics: ["CPU", "Retries", "Latency"],
    next: "Compare retry work with a CPU profile. Later CPU pressure could still prolong the incident.",
  },
} as const;
const ids = Record.keys(definitions);
export const HypothesisId = Schema.Literals(ids);
type HypothesisId = typeof HypothesisId.Type;
export const hypotheses = ids.map((id) => ({ id, ...definitions[id] }));
const fmt = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
export function check(s: Investigation, id: HypothesisId) {
  const h = definitions[id];
  const base = (name: string) =>
    stats(s.readings, name, s.baselineFrom, s.baselineTo);
  const focus = (name: string) => stats(s.readings, name, s.from, s.to);
  const latency = rise(s.readings, "Latency", s);
  const baseline = base("Latency"),
    spike = focus("Latency");
  const observations = h.metrics.map((name) => {
    const b = base(name),
      f = focus(name),
      t = rise(s.readings, name, s);
    const unit = s.signals.find((m) => m.name === name)?.unit ?? "";
    return (
      name +
      " · " +
      (b ? fmt(b.mean) + " " + unit + " baseline" : "missing baseline") +
      " · " +
      (f
        ? fmt(f.min) + "–" + fmt(f.max) + " " + unit + " in focus"
        : "missing focus") +
      (t === undefined ? "" : " · rise " + clock(t) + " UTC")
    );
  });
  const result = (verdict: string, why: string) => ({
    title: verdict,
    body: [h.title, why, ...observations, "Next · " + h.next].join("\n"),
  });
  const insufficient = (why: string) => result("Insufficient evidence", why);
  if (
    !baseline ||
    !spike ||
    baseline.points.length < 2 ||
    s.baselineTo > s.from ||
    latency === undefined ||
    spike.max <= Math.max(baseline.max, baseline.mean * 1.25)
  )
    return insufficient(
      "This selection does not establish a latency spike against an earlier, sampled baseline. Try a different interval or cohort.",
    );
  if (id === "pool") {
    const wait = rise(s.readings, "Pool wait", s);
    const limit = base("Pool limit");
    const drop =
      limit &&
      stats(s.readings, "Pool limit", s.baselineTo, s.to)?.points.find(
        (p) => p.value < limit.min,
      );
    if (!drop || wait === undefined)
      return insufficient(
        "A lower limit and a rise in waiting could not both be established.",
      );
    const event = s.logs.find(
      (l) =>
        l.pattern === "Connection pool configuration" &&
        within(l.at, s.baselineTo, s.to),
    );
    const peers = stats(s.peers, "Pool limit", s.from, s.to);
    observations.push(
      "Pool limit fell to " +
        fmt(drop.value) +
        " at " +
        clock(drop.at) +
        " UTC." +
        (peers
          ? " Other devices ranged from " +
            fmt(peers.min) +
            " to " +
            fmt(peers.max) +
            "."
          : " No control readings."),
    );
    if (event)
      observations.push(
        (event.at < s.from ? "Before focus · " : "") +
          clock(event.at) +
          " UTC · " +
          event.device +
          " · " +
          event.line,
      );
    return drop.at <= wait && wait < latency
      ? result(
          "Supports the pool hypothesis",
          "Capacity fell before the latency rise and waiting increased. The rollout also changed routing, so timing alone cannot isolate the cause.",
        )
      : result(
          "Timing weakens this explanation",
          "The observed order does not put the limit drop and increased waiting before latency.",
        );
  }
  const metric = id === "cpu" ? "CPU" : "Upstream latency";
  const first = rise(s.readings, metric, s);
  if ((base(metric)?.points.length ?? 0) < 2 || !focus(metric))
    return insufficient(
      "The comparison needs at least two sampled baseline intervals and a focus reading.",
    );
  if (first === undefined)
    return result(
      "Weakened as an initial cause",
      metric +
        " did not cross the rise threshold while upload latency increased.",
    );
  if (first === latency)
    return insufficient(
      "Both changes fall in the same ten-second interval. Their order is unresolved.",
    );
  return first > latency
    ? result(
        "Later symptom or amplifier",
        metric +
          " rose " +
          Math.round((first - latency) / 1000) +
          " seconds after latency. It may have contributed to the duration.",
      )
    : result(
        "Consistent with an earlier change",
        metric + " rose before latency. Check for a shared upstream cause.",
      );
}

export const checkKey = (s: Investigation, id: HypothesisId) =>
  JSON.stringify([s.ticket?.id, s.synthetic, s.start, s.end, id]);
