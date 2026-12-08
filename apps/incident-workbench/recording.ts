import { telemetry, type Workspace } from "./domain";

type Point = { at: number; device: string; version: string; synthetic?: true };
export type Reading = Point & { metric: string; value: number };
export type Log = Point & {
  line: string;
  level: string;
  pattern: string;
  fields: Readonly<Record<string, string>>;
  count: number;
};
export type Signal = {
  name: string;
  unit: string;
  description: string;
  family: string;
  key: string;
};
type Device = { device: string; version: string; affected: boolean };
export type Recording = {
  readings: Reading[];
  series: (metric: string) => readonly Reading[];
  logs: Log[];
  signals: Signal[];
  synthetic: boolean;
  anchor: number | null;
  devices: Device[];
};

const catalog = {
  Latency: [
    "ms",
    "End-to-end upload time, including connection waits and retries.",
  ],
  CPU: [
    "%",
    "Device processor utilization. Compare its onset with client retries.",
  ],
  Memory: ["%", "Share of device memory in use, including buffered uploads."],
  Retries: ["/s", "Additional upload attempts after a failed request."],
  "Pool wait": [
    "ms",
    "Time waiting for a free collector connection before sending.",
  ],
  "Pool limit": [
    "connections",
    "Configured ceiling for concurrent collector connections.",
  ],
  "Upstream latency": [
    "ms",
    "Collector processing time after the request arrives. Excludes client waits.",
  ],
  "Busy connections": [
    "connections",
    "Connections currently serving uploads. Compare with the pool limit.",
  ],
  "Pool waiters": ["requests", "Requests queued for a free connection."],
  Timeouts: ["/s", "Upload deadlines exceeded per second."],
  "Upload backlog": [
    "batches",
    "Unacknowledged telemetry batches held on the device.",
  ],
  "Upload rate": ["/s", "Batches acknowledged per second."],
  "Sample intake": ["/s", "Measurements entering the local buffer per second."],
  "Network RTT": ["ms", "Round-trip time to the collector network."],
  "Packet loss": ["%", "Share of probe packets lost in transit."],
  "DNS lookup": ["ms", "Time to resolve the collector address."],
  "TLS handshake": ["ms", "Time to establish a secure collector session."],
  "Disk wait": ["ms", "Time spent waiting for local storage."],
  "Disk use": ["%", "Share of persistent storage in use."],
  Temperature: [
    "°C",
    "Device enclosure temperature. Missing samples appear as gaps.",
  ],
  "Worker threads": [
    "threads",
    "Upload workers running or waiting for a connection.",
  ],
  "Buffer age": ["s", "Age of the oldest queued batch."],
} satisfies Record<string, [string, string]>;

// Other channels model normal variation around a reference value. Keep the
// family, unit and operating point together so the finder describes real series.
const reference: Record<string, [string, string, number][]> = {
  Network: [
    ["Ingress", "MiB/s", 2.4],
    ["Egress", "MiB/s", 8.7],
    ["TCP retransmits", "/s", 1.3],
    ["Open sockets", "sockets", 144],
    ["Receive queue", "KiB", 14],
    ["Send queue", "KiB", 24],
    ["Packet drops", "/s", 0.7],
    ["DNS cache hits", "%", 91],
  ],
  Storage: [
    ["Disk reads", "MiB/s", 8],
    ["Disk writes", "MiB/s", 17],
    ["Read latency", "ms", 2.5],
    ["Write latency", "ms", 4.4],
    ["Disk queue", "operations", 3],
    ["Inodes used", "%", 32],
    ["Disk busy", "%", 18],
    ["Journal size", "MiB", 128],
  ],
  Process: [
    ["Open files", "files", 278],
    ["Context switches", "/s", 670],
    ["Page faults", "/s", 12],
    ["Process reads", "MiB/s", 3.1],
    ["Process writes", "MiB/s", 11.4],
    ["Virtual memory", "GiB", 2.6],
    ["Run queue", "tasks", 3],
    ["Resident memory", "MiB", 678],
  ],
  Runtime: [
    ["GC pause", "ms", 3.8],
    ["GC collections", "/s", 0.6],
    ["Heap used", "MiB", 312],
    ["Heap committed", "MiB", 480],
    ["Allocations", "MiB/s", 28],
    ["Event loop lag", "ms", 4.2],
    ["Code cache", "MiB", 65],
    ["Scheduler delay", "ms", 1.6],
  ],
  Cache: [
    ["Cache hits", "%", 94],
    ["Cache evictions", "/s", 62],
    ["Cache requests", "/s", 860],
    ["Cache memory", "MiB", 140],
    ["Cache read latency", "ms", 0.8],
    ["Cache write latency", "ms", 1.3],
    ["Cache connections", "connections", 24],
    ["Cached keys", "keys", 41500],
  ],
  Collector: [
    ["Database query latency", "ms", 12],
    ["Database CPU", "%", 39],
    ["Commit duration", "ms", 5.2],
    ["Query payload", "KiB", 26],
    ["Transactions", "/s", 254],
    ["Rows returned", "rows", 86],
    ["Health endpoint", "ms", 4],
    ["Connection setup", "ms", 44],
  ],
  System: [
    ["CPU IO wait", "%", 2.4],
    ["CPU steal", "%", 0.4],
    ["One-minute load", "tasks", 2.1],
    ["Available memory", "GiB", 2.8],
    ["Swap used", "MiB", 17],
    ["Clock offset", "ms", 1.2],
    ["Fan speed", "rpm", 1700],
    ["Power draw", "W", 23],
  ],
  Sensors: [
    ["Input queue", "messages", 28],
    ["Sensor poll time", "ms", 14],
    ["Payload size", "KiB", 9.6],
    ["Compression ratio", "×", 3.4],
    ["Active sensors", "sensors", 42],
    ["Decode time", "ms", 2.3],
    ["Calibration age", "h", 11],
    ["Supply voltage", "V", 12],
  ],
};

function parseLog(point: Point, line: string, count = 1): Log {
  const prefix =
    /^\s*\[?(TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\b\]?[\s:-]*/i.exec(
      line,
    );
  const level =
    prefix?.[1]?.toUpperCase().replace("WARNING", "WARN") ?? "UNKNOWN";
  const message = line.slice(prefix?.[0].length ?? 0);
  const fields = new Map<string, string>();
  const label = message
    .replace(
      /(?:^|\s)([\w.-]+)=(?:"([^"]*)"|'([^']*)'|([^\s,;]+))[,;]?/g,
      (
        _,
        key: string,
        double: string | undefined,
        single: string | undefined,
        bare: string,
      ) => {
        fields.set(key, double ?? single ?? bare);
        return " ";
      },
    )
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\b\d+(?:\.\d+)?\b/g, "#");
  const pattern =
    label || [...fields.keys()].sort().join(" · ") || "Log message";
  return {
    ...point,
    line,
    level,
    pattern: pattern.charAt(0).toUpperCase() + pattern.slice(1),
    fields: Object.fromEntries(fields),
    count,
  };
}

function rollout(w: Workspace, samples: ReturnType<typeof telemetry>) {
  const trigger = samples.find(
    ({ observation: o, incidentIds }) =>
      o.device === "edge-fra-02" &&
      o.signal.kind === "metric" &&
      o.signal.metric === "Latency" &&
      o.signal.previous === 221 &&
      o.signal.value === 743 &&
      incidentIds.some((id) => w.incidents.some((i) => i.id === id)),
  );
  if (!trigger) return;
  if (
    samples.some(
      ({ at, observation: o }) =>
        at === trigger.at - 70_000 &&
        o.device === trigger.observation.device &&
        o.signal.kind === "log" &&
        o.signal.line ===
          "INFO rollout started · routing canary traffic to collector v2",
    )
  )
    return trigger;
}

function interpolate(points: Reading[], at: number) {
  const next = points.findIndex((p) => p.at >= at);
  if (next < 0) return points[points.length - 1]!.value;
  const b = points[next]!;
  if (!next) return b.value;
  const a = points[next - 1]!;
  return a.value + ((b.value - a.value) * (at - a.at)) / (b.at - a.at);
}

const keys: Record<keyof typeof catalog, string> = {
  Latency: "upload.request.duration",
  CPU: "system.cpu.utilization",
  Memory: "system.memory.used.ratio",
  Retries: "upload.retry.rate",
  "Pool wait": "db.client.pool.wait.duration",
  "Pool limit": "db.client.pool.max",
  "Upstream latency": "collector.request.duration",
  "Busy connections": "db.client.pool.active",
  "Pool waiters": "db.client.pool.waiters",
  Timeouts: "upload.timeout.rate",
  "Upload backlog": "upload.queue.depth",
  "Upload rate": "upload.ack.rate",
  "Sample intake": "sensor.measurement.rate",
  "Network RTT": "network.round.trip.duration",
  "Packet loss": "network.packet.loss",
  "DNS lookup": "network.dns.lookup.duration",
  "TLS handshake": "network.tls.handshake.duration",
  "Disk wait": "storage.disk.wait",
  "Disk use": "storage.disk.used.ratio",
  Temperature: "system.temperature",
  "Worker threads": "upload.worker.threads",
  "Buffer age": "upload.queue.oldest.age",
};

function frame(
  anchor: number,
  offset: number,
  source: Device,
  i: number,
  latency: number,
) {
  const { device, version, affected } = source;
  const wave = Math.sin(offset / 43 + i) + 0.4 * Math.cos(offset / 17 - i);
  const load = (start: number) =>
    affected && offset >= start
      ? Math.min(
          1,
          (offset - start + 10) / 30,
          Math.max(0, (170 - offset) / 120),
        )
      : 0;
  const wait = load(-60);
  const retry = load(-50);
  return {
    point: {
      at: anchor + offset * 1000,
      device,
      version,
      synthetic: true,
    } satisfies Point,
    t: offset,
    i,
    wave,
    affected,
    latency,
    load,
    wait,
    retry,
    constrained: affected && offset >= -70 && offset < 50,
  };
}
type Frame = ReturnType<typeof frame>;
type Measure = (f: Frame) => number | undefined;
const measures: Record<keyof typeof catalog, Measure> = {
  Latency: (f) => f.latency,
  CPU: (f) => 30 + 2 * (f.i % 6) + f.wave * 2 + 48 * f.load(-20),
  Memory: (f) => 52 + (f.i % 6) + f.wave + 9 * f.load(0),
  Retries: (f) => Math.round(28 * f.retry),
  "Pool wait": (f) => 3 + f.wave + 315 * f.wait,
  "Pool limit": (f) => (f.constrained ? 8 : 32),
  "Upstream latency": (f) => 54 + (f.i % 6) + f.wave * 2,
  "Busy connections": (f) =>
    f.constrained ? 8 : Math.round(12 + f.wave + 12 * f.wait),
  "Pool waiters": (f) => Math.round(44 * f.wait),
  Timeouts: (f) => Math.round(13 * f.load(-20)),
  "Upload backlog": (f) => Math.round(4 + f.wave + 185 * f.load(-30)),
  "Upload rate": (f) =>
    42 +
    f.wave -
    23 * f.retry +
    (f.affected && f.t >= 70 && f.t < 160 ? 21 : 0),
  "Sample intake": (f) => 420 + 10 * f.wave,
  "Network RTT": (f) => 18 + (f.i % 6) + f.wave,
  "Packet loss": (f) => 0.1 + f.wave * 0.05,
  "DNS lookup": (f) => 5 + f.wave,
  "TLS handshake": (f) => 36 + (f.i % 6) + f.wave,
  "Disk wait": (f) => 2 + f.wave / 2,
  "Disk use": (f) => 39 + 3 * (f.i % 6),
  Temperature: (f) =>
    f.t >= -170 && f.t <= -120
      ? undefined
      : 38 + (f.i % 6) + f.wave / 2 + f.load(-20) * 2,
  "Worker threads": (f) => Math.round(16 + 32 * f.retry),
  "Buffer age": (f) => 1 + 14 * f.load(-20),
};
const channels = new Map<string, { signal: Signal; measure: Measure }>();
for (const [name, [unit, description]] of Object.entries(catalog)) {
  if (!(name in keys)) continue;
  const key = keys[name as keyof typeof keys];
  const family = key.split(".")[0]!;
  channels.set(name, {
    signal: {
      name,
      unit,
      description,
      key,
      family: family.charAt(0).toUpperCase() + family.slice(1),
    },
    measure: measures[name as keyof typeof measures],
  });
}
for (const [family, entries] of Object.entries(reference)) {
  for (const [name, unit, base] of entries) {
    const phase = channels.size;
    const key = (family + "." + name).toLowerCase().replace(/[ -]/g, ".");
    channels.set(name, {
      signal: {
        name,
        unit,
        key,
        family,
        description: `${family} · ${name} per device. Compare the selected interval with its baseline.`,
      },
      measure: (f) => {
        const value =
          base *
          (1 +
            0.025 * f.wave +
            0.035 * Math.sin(f.i + phase + f.t / (phase + 20)));
        return [
          "sockets",
          "operations",
          "files",
          "tasks",
          "connections",
          "keys",
          "rows",
          "messages",
          "sensors",
          "rpm",
        ].includes(unit)
          ? Math.round(value)
          : value;
      },
    });
  }
}

function fleet(actual: Reading[], anchor: number, canary: string) {
  const seeded = actual
    .filter((p) => p.at === anchor && p.metric === "Latency")
    .map(({ device, version }) => ({
      device,
      version,
      affected: device === canary,
    }));
  const cities = ["fra", "ams", "ber", "lhr", "mad", "par", "vie", "osl"];
  const versions = ["4.8.2", "4.8.1", "4.7.6"];
  const extra = Array.from({ length: 114 }, (_, i) => ({
    device: `edge-${cities[i % cities.length]}-${101 + i}`,
    version: i < 7 ? "4.8.2" : versions[i % versions.length]!,
    affected: i < 7,
  }));
  return [...seeded, ...extra];
}

function frames(
  actual: Reading[],
  anchor: number,
  devices: Device[],
  canary: string,
) {
  const points = actual.filter(
    (p) => p.metric === "Latency" && Math.abs(p.at - anchor) <= 300_000,
  );
  const byDevice = Map.groupBy(points, (p) => p.device);
  const curve = byDevice.get(canary)!;
  const result: Frame[] = [];
  for (let t = -600; t <= 300; t += 10) {
    const at = anchor + t * 1000;
    for (const [i, d] of devices.entries()) {
      const observed = byDevice.get(d.device);
      const latency = observed
        ? interpolate(observed, at)
        : d.affected
          ? interpolate(curve, at) * (1 + 0.025 * Math.cos(i + t / 60))
          : 207 + 14 * Math.sin(i + t / 45);
      result.push(frame(anchor, t, d, i, latency));
    }
  }
  return result;
}

// Each routine stream belongs to a fixed device. Store one example and its
// frequency per ten-second bucket, including quiet background in overall counts.
function routineStreams() {
  const components = [
    "Inventory sync",
    "Audit forwarder",
    "Config watcher",
    "Label cache",
    "Metrics exporter",
    "Event router",
    "Batch writer",
    "Sensor gateway",
    "Health monitor",
    "Trace relay",
    "Session cache",
    "Clock monitor",
    "Update agent",
    "Status publisher",
    "Queue consumer",
    "Schema registry",
    "Lease manager",
    "Route planner",
    "Alert relay",
  ];
  const messages = [
    "cycle completed result=ok",
    "snapshot saved entries=240",
    "checkpoint committed partition=3",
    "policy evaluated decision=allow",
    "connection reused transport=tls",
    "cache refreshed entries=420",
    "peer heartbeat state=connected",
    "metadata synchronized result=ok",
  ];
  return components.flatMap((component, i) =>
    messages.map((message, j) => ({
      owner: (i * messages.length + j) % 120,
      line: `DEBUG ${component} · ${message}`,
      count: 12 + ((i * 7 + j * 13) % 89),
    })),
  );
}
function addLogs(logs: Log[], samples: Frame[]) {
  const routines = Map.groupBy(routineStreams(), (r) => r.owner);
  for (const f of samples) {
    const { point, t, affected, constrained, i, wait } = f;
    const log = (line: string, count = 1) =>
      logs.push(parseLog(point, line, count));
    const route = constrained ? "v2" : "v1";
    for (const r of routines.get(i) ?? []) log(r.line, r.count);
    log("WARN Cache entry expired cache=device_labels", 148);
    log("DEBUG Sample accepted source=sensor", 1320);
    log(
      `INFO Upload acknowledged collector=${route} status=200`,
      Math.round(measures["Upload rate"](f)! * 10),
    );
    if (t % 30 === 0)
      log(
        "INFO Pool settings limit=" +
          (constrained ? 8 : 32) +
          " collector=" +
          route,
      );
    if (!affected && i === 1 && t >= 0 && t <= 70)
      log("ERROR Metadata lookup failed host=inventory.internal code=DNS", 24);
    if (!affected) continue;
    if (t === -70)
      log(
        "INFO Connection pool configuration previous=32 limit=8 collector=v2",
      );
    if (t === 50)
      log("INFO Connection pool restored previous=8 limit=32 collector=v1");
    if (wait)
      log(
        `WARN Connection acquisition delayed wait_ms=${Math.round(measures["Pool wait"](f)!)} collector=${route}`,
        Math.ceil(154 * wait),
      );
    const retries = measures.Retries(f)!;
    const timeouts = measures.Timeouts(f)!;
    if (retries)
      log(
        `WARN Upload retried attempt=${t % 30 === 0 ? 3 : 2} collector=${route}`,
        retries * 10,
      );
    if (timeouts)
      log(
        `ERROR Collector request timeout collector=${route} status=504`,
        timeouts * 10,
      );
    if (t >= -10 && t <= 100)
      log("WARN Batch queued for replay reason=deadline", 18);
    if (t >= 60 && t <= 150)
      log("INFO Buffered upload replayed collector=v1", 22);
  }
}

const cache = new WeakMap<Workspace, Recording>();
export function recording(w: Workspace): Recording {
  const cached = cache.get(w);
  if (cached) return cached;
  const samples = telemetry(w);
  const readings: Reading[] = [];
  const logs: Log[] = [];
  for (const {
    at,
    observation: { device, version, signal },
  } of samples) {
    const point = { at, device, version };
    if (signal.kind === "log") logs.push(parseLog(point, signal.line));
    else
      readings.push({ ...point, metric: signal.metric, value: signal.value });
  }
  readings.sort((a, b) => a.at - b.at);
  const trigger = rollout(w, samples);
  const inventory = new Map<string, Device>();
  const synthetic: Frame[] = [];
  if (trigger) {
    const canary = trigger.observation.device;
    const devices = fleet(readings, trigger.at, canary);
    for (const d of devices) inventory.set(d.device, d);
    synthetic.push(...frames(readings, trigger.at, devices, canary));
    addLogs(logs, synthetic);
  }
  logs.sort((a, b) => a.at - b.at);
  const actual = Map.groupBy(readings, (r) => r.metric);
  const signals = [...channels.values()]
    .map((c) => c.signal)
    .filter((s) => trigger || actual.has(s.name));
  const recent = new Map<string, Reading[]>();
  function series(metric: string): readonly Reading[] {
    const measured = actual.get(metric) ?? [];
    const channel = channels.get(metric);
    if (!trigger || !channel) return measured;
    const cached = recent.get(metric);
    if (cached) return cached;
    const known = new Set(measured.map((p) => p.device + "/" + p.at));
    const result = measured.slice();
    for (const f of synthetic) {
      if (known.has(f.point.device + "/" + f.point.at)) continue;
      const value = channel.measure(f);
      if (value !== undefined)
        result.push({
          ...f.point,
          metric,
          value: Math.round(value * 100) / 100,
        });
    }
    result.sort((a, b) => a.at - b.at);
    // Keep the ten visible tracks plus a few comparison signals.
    if (recent.size >= 16) recent.delete(recent.keys().next().value!);
    recent.set(metric, result);
    return result;
  }
  const data = {
    readings,
    logs,
    signals,
    series,
    devices: [...inventory.values()],
    anchor: trigger?.at ?? null,
    synthetic: !!trigger,
  };
  cache.set(w, data);
  return data;
}
