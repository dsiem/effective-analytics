import {
  ingest,
  report,
  sampleLimit,
  telemetry,
  triage,
  type Observation,
  type Rule,
  type Resolution,
  type Status,
  type Workspace,
} from "./domain.ts";

const rules: Rule[] = [
  {
    id: "cpu",
    description: "A device reports CPU utilization above 90%.",
    referenceSql: `SELECT id FROM observations\nWHERE metric = 'CPU' AND value > 90`,
    name: "High CPU utilization",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "above", metric: "CPU", value: 90 },
  },
  {
    id: "latency",
    description:
      "Request latency rises by at least 50% from the supplied previous reading. Ignore zero baselines.",
    referenceSql: `SELECT id FROM observations\nWHERE metric = 'Latency' AND previous > 0 AND value > previous\n  AND (value - previous) / NULLIF(previous, 0) >= 0.5 - 2.220446049250313e-16`,
    name: "Request latency spike",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Critical",
    condition: { kind: "increase", metric: "Latency", value: 50 },
  },
  {
    id: "memory",
    description: "A device reports memory utilization above 85%.",
    referenceSql: `SELECT id FROM observations\nWHERE metric = 'Memory' AND value > 85`,
    name: "Memory pressure",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "above", metric: "Memory", value: 85 },
  },
  {
    id: "tls",
    description:
      "A device logs a line containing “TLS handshake failed”, ignoring case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'tls handshake failed') > 0`,
    name: "TLS handshake failure",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "TLS handshake failed" },
  },
  {
    id: "watchdog",
    description:
      "A device logs a line containing “watchdog reset”, ignoring case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'watchdog reset') > 0`,
    name: "Device watchdog reset",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Critical",
    condition: { kind: "log", pattern: "watchdog reset" },
  },
  {
    id: "queue",
    description: "A device logs a line containing “queue full”, ignoring case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'queue full') > 0`,
    name: "Telemetry queue full",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "queue full" },
  },
  {
    id: "growth",
    description:
      "Memory utilization rises by at least 25% relative to the supplied previous reading. Ignore zero baselines.",
    referenceSql: `SELECT id FROM observations\nWHERE metric = 'Memory' AND previous > 0 AND value > previous\n  AND (value - previous) / NULLIF(previous, 0) >= 0.25 - 2.220446049250313e-16`,
    name: "Rapid memory growth",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "increase", metric: "Memory", value: 25 },
  },
  {
    id: "retry",
    description:
      "A device logs a line containing “retry limit”, ignoring case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'retry limit') > 0`,
    name: "Upload retry limit reached",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Low",
    condition: { kind: "log", pattern: "retry limit" },
  },
  {
    id: "restart",
    description:
      "A device logs a line containing “app restarted”, ignoring case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'app restarted') > 0`,
    name: "App restart",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "app restarted" },
  },
  {
    id: "restart-config",
    description:
      "Count each “app restarted” log when the same device logs “configuration changed” within ten minutes before or after it, including either boundary. Match substrings regardless of case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'app restarted') > 0
  AND EXISTS (
    SELECT 1 FROM observations s
    WHERE s.device = observations.device
      AND abs(s.at_ms - observations.at_ms) <= 600000
      AND strpos(lower(s.line), 'configuration changed') > 0
  )`,
    name: "Restart after configuration change",
    enabled: true,
    parentId: "restart",
    autoResolve: "Expected behavior",
    severity: "Low",
    condition: { kind: "log", pattern: "configuration changed" },
  },
  {
    id: "restart-security",
    description:
      "Count each “app restarted” log when the same device logs “security alert” within ten minutes before or after it, including either boundary. Match substrings regardless of case.",
    referenceSql: `SELECT id FROM observations\nWHERE strpos(lower(line), 'app restarted') > 0
  AND EXISTS (
    SELECT 1 FROM observations s
    WHERE s.device = observations.device
      AND abs(s.at_ms - observations.at_ms) <= 600000
      AND strpos(lower(s.line), 'security alert') > 0
  )`,
    name: "Restart with security alert",
    enabled: true,
    parentId: "restart",
    autoResolve: null,
    severity: "Critical",
    condition: { kind: "log", pattern: "security alert" },
  },
];

const minute = 60_000;
const devices = [
  { device: "edge-ber-04", version: "4.8.2" },
  { device: "edge-ams-12", version: "4.8.1" },
  { device: "edge-lhr-07", version: "4.7.6" },
  { device: "edge-fra-02", version: "4.8.2" },
  { device: "edge-ber-09", version: "4.8.1" },
  { device: "edge-ams-03", version: "4.8.2" },
];

function signals(offset: number) {
  return {
    restart: {
      kind: "log",
      line: "INFO supervisor app restarted, process ready",
    },
    cpu: {
      kind: "metric",
      metric: "CPU",
      value: 93 + (offset % 7),
      previous: 61 + (offset % 21),
    },
    latency: {
      kind: "metric",
      metric: "Latency",
      value: 740 + (offset % 330),
      previous: 218 + (offset % 95),
    },
    memory: {
      kind: "metric",
      metric: "Memory",
      value: 86 + (offset % 11),
      previous: 79,
    },
    growth: {
      kind: "metric",
      metric: "Memory",
      value: 74 + (offset % 9),
      previous: 51,
    },
    tls: {
      kind: "log",
      line: "ERROR uplink TLS handshake failed (certificate expired) while connecting to collector",
    },
    watchdog: {
      kind: "log",
      line: "ERROR kernel watchdog reset after 30 s without a heartbeat",
    },
    queue: {
      kind: "log",
      line: "WARN exporter queue full, dropping batch of 256 samples",
    },
    retry: {
      kind: "log",
      line: "WARN sync upload retry limit reached after 5 attempts, retaining local copy",
    },
  } satisfies Record<string, Observation["signal"]>;
}

const reports = [
  [
    "Missing readings after firmware update",
    "The gateway is online, but the fleet view has gaps every few minutes. This started after yesterday’s rollout.",
  ],
  [
    "Device drops offline during sync",
    "The connection disappears as soon as I start a full sync. A restart helped once, then the problem returned.",
  ],
  [
    "Dashboard shows stale device health",
    "The local display updates every minute, but the dashboard still shows the values from the start of my shift.",
  ],
] as const;

type Source =
  | keyof ReturnType<typeof signals>
  | "rollout"
  | "human"
  | "config"
  | "security";
const mix: Source[] = [
  "latency",
  "cpu",
  "memory",
  "cpu",
  "tls",
  "latency",
  "config",
  "restart",
  "security",
  "human",
  "growth",
  "queue",
  "cpu",
  "retry",
  "watchdog",
  "latency",
];
const rolloutAge = 3;
const recent: [number, Source, Status, string, string?][] = [
  [rolloutAge, "rollout", "New", ""],
  [
    12,
    "cpu",
    "Investigating",
    "Maya Chen",
    "Checking whether the spike coincides with the latest firmware rollout.",
  ],
  [18, "security", "New", ""],
  [24, "tls", "Triaged", "Diagnostics Agent"],
  [36, "config", "Resolved", ""],
  [43, "human", "New", ""],
  [54, "restart", "New", ""],
  [68, "watchdog", "Investigating", "Alex Rivera"],
  [92, "memory", "Triaged", "Triage Agent"],
  [133, "queue", "New", ""],
  [
    166,
    "retry",
    "Resolved",
    "Sam Patel",
    "The buffered samples uploaded on the next sync.",
  ],
  [210, "growth", "Investigating", "Jordan Kim"],
];

type Device = (typeof devices)[number];
type Emit = (device: Device, signal: Observation["signal"], at: number) => void;

function rollout(emit: Emit, canary: Device, at: number) {
  const latency = [205, 218, 210, 216, 221, 743, 612, 344, 224];
  for (const [index, value] of latency.entries()) {
    const time = at + (index - 5) * 55_000;
    if (index === 4) {
      emit(
        canary,
        {
          kind: "log",
          line: "INFO rollout started · routing canary traffic to collector v2",
        },
        time - 15000,
      );
    }
    if (index === 5) {
      emit(
        canary,
        { kind: "log", line: "WARN collector v2 timed out · retrying upload" },
        time - 12000,
      );
    }
    if (index === 6) {
      emit(
        canary,
        {
          kind: "log",
          line: "INFO rollout paused · restored route to collector v1",
        },
        time - 10000,
      );
    }
    for (const [i, device] of devices.entries()) {
      const peer = (step: number) => 178 + i * 7 + (((step + i + 8) * 13) % 29);
      emit(
        device,
        {
          kind: "metric",
          metric: "Latency",
          value: device === canary ? value : peer(index),
          previous:
            device === canary ? (latency[index - 1] ?? 212) : peer(index - 1),
        },
        time,
      );
    }
    if (index === latency.length - 1) {
      emit(
        canary,
        {
          kind: "log",
          line: "INFO collector v1 acknowledged all pending uploads",
        },
        time + 1000,
      );
    }
  }
}

export function seed(now: number): Workspace {
  let workspace: Workspace = { incidents: [], rules, recent: [] };
  const emit: Emit = (device, signal, at) => {
    workspace = ingest(workspace, { ...device, signal }, at);
  };
  const outcomes: Resolution[] = [
    "Fixed",
    "Self-recovered",
    "Fixed",
    "Duplicate",
    "False positive",
    "Other",
  ];
  function add(
    age: number,
    source: Source,
    status: Status,
    owner: string,
    note = "",
  ) {
    const created = now - age * minute;
    const context = devices[(age + Math.floor(age / 1440)) % devices.length]!;
    if (source === "rollout") {
      rollout(emit, context, created);
    } else if (source === "human") {
      emit(
        context,
        {
          kind: "log",
          line: "WARN sync stalled · waiting for a collector acknowledgement",
        },
        created - minute,
      );
      emit(
        context,
        { kind: "metric", metric: "Latency", value: 294, previous: 220 },
        created - 15000,
      );
      const [title, description] = reports[age % reports.length]!;
      workspace = report(
        workspace,
        { ...context, title, description, severity: "Unrated", owner: "" },
        created,
      );
    } else {
      const nested = source === "config" || source === "security";
      const trigger = signals(age)[nested ? "restart" : source];
      const baseline =
        trigger.kind === "metric" ? trigger.previous : 41 + (age % 16);
      const metric = trigger.kind === "metric" ? trigger.metric : "CPU";
      emit(
        context,
        { kind: "metric", metric, value: baseline, previous: baseline - 3 },
        created - 2 * minute,
      );
      if (nested) {
        const line =
          source === "config"
            ? "INFO configuration changed during scheduled rollout"
            : "WARN security alert from the device integrity monitor";
        emit(context, { kind: "log", line }, created - minute);
      }
      emit(context, trigger, created);
      emit(
        context,
        {
          kind: "metric",
          metric,
          value: baseline + 2,
          previous: trigger.kind === "metric" ? trigger.value : baseline,
        },
        created + minute,
      );
    }
    const incident = workspace.incidents[0];
    if (!incident || incident.created !== created)
      throw new Error(`Sample ${source} did not open an incident`);
    if (source === "config") return;
    const resolution =
      status === "Resolved"
        ? outcomes[(age + Math.floor(age / 1440)) % outcomes.length]!
        : null;
    workspace = triage(
      workspace,
      [incident.id],
      { status, owner, resolution },
      note,
      created + 5 * minute,
    );
  }

  for (let day = 29; day >= 1; day--) {
    const count = 1 + ((day * 7) % 5) + (day === 3 || day === 11 ? 6 : 0);
    for (let i = count - 1; i >= 0; i--) {
      const age = day * 1440 - 480 + i * 119;
      const active = day < 6 && i === 0;
      add(
        age,
        mix[(day * 3 + i) % mix.length]!,
        active ? "Investigating" : "Resolved",
        day % 2 ? "Maya Chen" : "Alex Rivera",
      );
    }
  }
  for (const entry of recent.toReversed()) add(...entry);
  return workspace;
}

// Older demos kept only the rule-matching window. A later submission can
// create a samples array from that window without the original demo history.
export function restoreDemoSamples(workspace: Workspace): Workspace {
  const retained = telemetry(workspace);
  if (retained.length >= sampleLimit) return workspace;
  const oldest = workspace.incidents.at(-1);
  if (oldest && retained[0] && retained[0].at <= oldest.created)
    return workspace;
  const tickets = new Map(workspace.incidents.map((i) => [i.id, i]));
  const spike = tickets.get("INC-1113");
  if (!spike) return workspace;
  const demo = seed(spike.created + rolloutAge * minute);
  for (const incident of demo.incidents) {
    const saved = tickets.get(incident.id);
    if (saved?.created !== incident.created || saved.device !== incident.device)
      return workspace;
  }

  const key = ({ at, observation }: (typeof retained)[number]) =>
    JSON.stringify([at, observation]);
  const existing = new Set(retained.map(key));
  const missing = telemetry(demo).filter(
    (sample) => !existing.has(key(sample)),
  );
  const available = sampleLimit - retained.length;
  const samples = [...missing.slice(-available), ...retained].sort(
    (a, b) => a.at - b.at,
  );
  return { ...workspace, samples };
}
