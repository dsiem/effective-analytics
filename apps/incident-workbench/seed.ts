import {
  ingest,
  report,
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
    name: "High CPU utilization",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "above", metric: "CPU", value: 90 },
  },
  {
    id: "latency",
    name: "Request latency spike",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Critical",
    condition: { kind: "increase", metric: "Latency", value: 50 },
  },
  {
    id: "memory",
    name: "Memory pressure",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "above", metric: "Memory", value: 85 },
  },
  {
    id: "tls",
    name: "TLS handshake failure",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "TLS handshake failed" },
  },
  {
    id: "watchdog",
    name: "Device watchdog reset",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Critical",
    condition: { kind: "log", pattern: "watchdog reset" },
  },
  {
    id: "queue",
    name: "Telemetry queue full",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "queue full" },
  },
  {
    id: "growth",
    name: "Rapid memory growth",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "High",
    condition: { kind: "increase", metric: "Memory", value: 25 },
  },
  {
    id: "retry",
    name: "Upload retry limit reached",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Low",
    condition: { kind: "log", pattern: "retry limit" },
  },
  {
    id: "restart",
    name: "App restart",
    enabled: true,
    parentId: null,
    autoResolve: null,
    severity: "Medium",
    condition: { kind: "log", pattern: "app restarted" },
  },
  {
    id: "restart-config",
    name: "Restart after configuration change",
    enabled: true,
    parentId: "restart",
    autoResolve: "Expected behavior",
    severity: "Low",
    condition: { kind: "log", pattern: "configuration changed" },
  },
  {
    id: "restart-security",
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
const recent: [number, Source, Status, string, string?][] = [
  [3, "latency", "New", ""],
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

export function seed(now: number): Workspace {
  let workspace: Workspace = { incidents: [], rules, recent: [] };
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
    if (source === "human") {
      const [title, description] = reports[age % reports.length]!;
      workspace = report(
        workspace,
        { ...context, title, description, severity: "Unrated", owner: "" },
        created,
      );
    } else {
      const nested = source === "config" || source === "security";
      if (nested) {
        const line =
          source === "config"
            ? "INFO configuration changed during scheduled rollout"
            : "WARN security alert from the device integrity monitor";
        workspace = ingest(
          workspace,
          { ...context, signal: { kind: "log", line } },
          created - minute,
        );
      }
      workspace = ingest(
        workspace,
        { ...context, signal: signals(age)[nested ? "restart" : source] },
        created,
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
