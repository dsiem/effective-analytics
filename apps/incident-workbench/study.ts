import { logFilters } from "./log-filters";
import { recording } from "./recording";
import { telemetry } from "./domain";
import type { Destination, Msg, Filters } from "./model";
import type { Reading, Log, Signal } from "./recording";
import type { Finding, Workspace } from "./domain";

export interface Study {
  start: number;
  end: number;
  from: number;
  to: number;
  baselineFrom: number;
  baselineTo: number;
  contextFrom: number;
  cursor: number;
  opened: number | undefined;
  zoom: boolean;
  compare: boolean;
  tracks: readonly string[];
  signals: readonly Signal[];
  readings: readonly Reading[];
  peers: readonly Reading[];
  logs: readonly Log[];
  peerLogs: readonly Log[];
  pattern: string;
  synthetic: boolean;
  anchor: string;
  onset: number | undefined;
  deviceCount: number;
  peerCount: number;
  filters: Filters;
}
export interface Actions {
  set: (
    patch: Record<string, string>,
    destination?: typeof Destination.Type,
  ) => Msg;
  pin: (title: string, body: string) => Msg;
}

export const minute = 60_000;
export const clock = (at: number) => new Date(at).toISOString().slice(11, 19);
export const stamp = (at: number) =>
  new Date(at).toISOString().slice(0, 19).replace("T", " ");
export const within = (t: number, a: number, b: number) => t >= a && t < b;
export const total = (logs: readonly Log[], from: number, to: number) =>
  logs.reduce((n, l) => n + (within(l.at, from, to) ? l.count : 0), 0);
const valid = (
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
) => {
  const n = Number(value);
  return value && Number.isSafeInteger(n) && n >= min && n <= max
    ? n
    : fallback;
};
export function stats(
  rows: readonly Reading[],
  metric: string,
  from: number,
  to: number,
) {
  const buckets = new Map<number, { sum: number; n: number }>();
  for (const r of rows) {
    if (r.metric !== metric || !within(r.at, from, to)) continue;
    const at = Math.floor((r.at - from) / 10000) * 10000 + from;
    const b = buckets.get(at) ?? { sum: 0, n: 0 };
    b.sum += r.value;
    b.n++;
    buckets.set(at, b);
  }
  const points = Array.from(buckets, ([at, b]) => ({
    at,
    value: b.sum / b.n,
  })).sort((a, b) => a.at - b.at);
  if (!points.length) return undefined;
  const values = points.map((p) => p.value);
  return {
    points,
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    max: Math.max(...values),
    min: Math.min(...values),
  };
}
export function rise(
  rows: readonly Reading[],
  metric: string,
  s: Pick<Study, "baselineFrom" | "baselineTo" | "start" | "from" | "to">,
) {
  if (!metric || s.baselineTo > s.from) return undefined;
  const base = stats(rows, metric, s.baselineFrom, s.baselineTo);
  if (!base || base.points.length < 2) return undefined;
  const threshold = Math.max(base.max, base.mean * 1.25);
  return stats(
    rows,
    metric,
    Math.max(s.start, s.baselineTo),
    s.to,
  )?.points.find((p) => p.value > threshold)?.at;
}

const sourceSelection = (f: Filters) => ({
  id: f.incident,
  scope: f.scope,
  version: f.version,
  device: f.device,
  chosen: f.tracks,
  symptom: f.anchor,
  center: f.center,
  sourceKind: f.source,
  windowStart: f.windowStart,
  windowEnd: f.windowEnd,
});
function source(w: Workspace, selection: ReturnType<typeof sourceSelection>) {
  const {
    id,
    scope,
    version,
    device,
    chosen,
    symptom,
    center,
    sourceKind,
    windowStart,
    windowEnd,
  } = selection;
  const data = recording(w);
  const ticket = w.incidents.find((i) => i.id === id);
  const samples = telemetry(w);
  const opened = ticket?.created;
  const retained = !ticket && sourceKind === "records";
  const latest = (samples.at(-1)?.at ?? 0) + 1;
  const until = valid(windowEnd, latest, 1, 8e15);
  const since = valid(windowStart, until - 60 * minute, 0, until - 1);
  const pivot = retained
    ? Math.floor((since + until) / 2)
    : valid(center, opened ?? samples.at(-1)?.at ?? 0, 0, 8e15);
  const demo = !retained && data.anchor === pivot;
  const start = retained ? since : pivot - 10 * minute,
    end = retained ? until : pivot + (demo ? 5 : 10) * minute;
  const available = demo
    ? data.signals
    : data.signals.filter((s) =>
        samples.some(
          (e) =>
            within(e.at, start, end) &&
            e.observation.signal.kind === "metric" &&
            e.observation.signal.metric === s.name,
        ),
      );
  const inventory = [
    ...new Map(
      [
        ...samples
          .filter((e) => within(e.at, start, end))
          .map((e) => ({
            device: e.observation.device,
            version: e.observation.version,
            affected: false,
          })),
        ...(demo ? data.devices : []),
      ].map((d) => [d.device, d]),
    ).values(),
  ];
  const controls = new Set(
    data.devices.filter((d) => !d.affected).map((d) => d.device),
  );
  const affected = new Set(
    inventory.filter((d) => d.affected).map((d) => d.device),
  );
  const selected =
    scope ??
    (device
      ? "device"
      : demo && ticket
        ? "affected"
        : ticket?.device
          ? "device"
          : "all");
  const target = device || ticket?.device || "";
  const cohort = (d: string) =>
    selected === "affected"
      ? affected.has(d)
      : selected === "peers"
        ? controls.has(d)
        : selected === "device"
          ? d === target
          : true;
  const eligible = (r: { at: number; version: string; synthetic?: true }) =>
    within(r.at, start, end) &&
    (!version || r.version === version) &&
    (demo || !r.synthetic);
  const logs = data.logs.filter(eligible);
  const actual = samples.filter(
    (e) =>
      within(e.at, start, end) &&
      (!version || e.observation.version === version),
  );
  const devices = new Set([
    ...actual.map((e) => e.observation.device),
    ...(demo
      ? inventory
          .filter((d) => !version || d.version === version)
          .map((d) => d.device)
      : []),
  ]);
  const deviceCount = [...devices].filter(cohort).length;
  const peerCount = devices.size - deviceCount;
  const names = available.map((s) => s.name);
  const trigger = actual.find(
    (e) => e.at === opened && ticket && e.incidentIds.includes(ticket.id),
  )?.observation.signal;
  const defaultMetric = demo
    ? "Latency"
    : trigger?.kind === "metric"
      ? trigger.metric
      : ticket
        ? ""
        : (names[0] ?? "");
  const anchor =
    symptom === "" || (symptom && names.includes(symptom))
      ? symptom
      : defaultMetric;
  const defaults = demo
    ? ["Latency", "CPU", "Memory", "Retries"]
    : names.slice(0, 4);
  const tracks = [
    ...new Set(
      (chosen === undefined ? defaults : chosen.split(",")).filter((n) =>
        names.includes(n),
      ),
    ),
  ].slice(0, 10);
  const series = (name: string) => data.series(name).filter(eligible);
  const needed = new Set([
    ...tracks,
    anchor,
    "Latency",
    "CPU",
    "Pool wait",
    "Pool limit",
    "Upstream latency",
    "Retries",
  ]);
  const readings: Reading[] = [],
    peers: Reading[] = [];
  for (const name of needed)
    if (names.includes(name))
      for (const r of series(name))
        (cohort(r.device) ? readings : peers).push(r);
  const label =
    selected === "device"
      ? target
      : selected === "affected"
        ? "Affected canaries"
        : selected === "peers"
          ? "Unaffected peers"
          : "All devices";
  return {
    ticket,
    opened,
    pivot,
    start,
    end,
    synthetic: demo,
    signals: available,
    tracks,
    anchor,
    readings,
    peers,
    logs: logs.filter((l) => cohort(l.device)),
    peerLogs: logs.filter((l) => !cohort(l.device)),
    deviceCount,
    peerCount,
    inventory,
    controls,
    seriesCount: data.devices.length * available.length,
    affected,
    selected,
    target,
    label,
    version: version ?? "",
    series,
    cohort,
    devices,
  };
}

// Cursor movement and local log filters can reuse the same scoped recording.
let last:
  | { workspace: Workspace; key: string; value: ReturnType<typeof source> }
  | undefined;
export function study(w: Workspace, f: Filters) {
  const args = sourceSelection(f);
  const key = JSON.stringify(args);
  if (!last || last.workspace !== w || last.key !== key)
    last = { workspace: w, key, value: source(w, args) };
  const src = last.value;
  const { start, end, pivot } = src;
  const from = valid(
    f.from,
    src.ticket
      ? pivot - (src.synthetic ? 20_000 : 2 * minute)
      : Math.floor((start + end) / 2),
    start,
    end - 1,
  );
  const to = valid(
    f.to,
    !src.ticket
      ? end
      : Math.min(
          end,
          Math.max(from + 1, pivot + (src.synthetic ? 220_000 : 3 * minute)),
        ),
    from + 1,
    end,
  );
  const baselineFrom = valid(f.baselineFrom, start, start, end - 1);
  const baselineTo = valid(
    f.baselineTo,
    Math.max(
      baselineFrom + 1,
      src.ticket ? start + 5 * minute : Math.floor((start + end) / 2),
    ),
    baselineFrom + 1,
    end,
  );
  const contextFrom = Math.max(
    start,
    from - valid(f.lookback, 0, 0, 20) * minute,
  );
  const zoom = f.zoom === "1",
    compare = f.compare === "1" && src.peerCount > 0;
  const left = zoom ? from : start,
    right = zoom ? to : end;
  const cursor = valid(
    f.cursor,
    Math.min(right - 1, Math.max(left, pivot)),
    left,
    right - 1,
  );
  const onset = rise(src.readings, src.anchor, {
    from,
    start,
    to,
    baselineFrom,
    baselineTo,
  });
  return {
    ...src,
    from,
    to,
    baselineFrom,
    baselineTo,
    contextFrom,
    cursor,
    zoom,
    compare,
    onset,
    pattern: f.pattern ?? "",
    filters: f,
  } satisfies Study & typeof src;
}
export type Investigation = ReturnType<typeof study>;
export const scopeText = (s: Investigation) =>
  [
    s.label +
      " · " +
      s.deviceCount +
      " devices" +
      (s.version ? " · v" + s.version : ""),
    stamp(s.from) + " – " + stamp(s.to) + " UTC",
    "Baseline " + clock(s.baselineFrom) + "–" + clock(s.baselineTo),
    s.contextFrom < s.from
      ? "Log changes from " + clock(s.contextFrom)
      : "Log changes start at focus",
    s.anchor
      ? "Symptom " + s.anchor
      : s.ticket
        ? "Reference · incident opening"
        : "No reference metric",
    s.synthetic
      ? "Synthetic recording · 10 s aggregates"
      : "Retained submissions",
  ].join(" · ");
export function studyFilters(s: Investigation) {
  return {
    ...s.filters,
    incident: s.ticket?.id ?? "",
    center: String(s.pivot),
    scope: s.selected,
    device: s.target,
    from: String(s.from),
    to: String(s.to),
    baselineFrom: String(s.baselineFrom),
    baselineTo: String(s.baselineTo),
    tracks: s.tracks.join(","),
    cursor: String(s.cursor),
    anchor: s.anchor,
  };
}
export function capture(
  s: Investigation,
  revision: number,
  title: string,
  body: string,
): Finding {
  return {
    incident: s.ticket?.id ?? "",
    title,
    body,
    scope: [scopeText(s), logFilters(s.filters).labels]
      .filter(Boolean)
      .join(" · "),
    revision,
    filters: studyFilters(s),
  };
}
