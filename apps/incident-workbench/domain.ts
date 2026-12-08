import { Schema } from "effect";

export const statuses = [
  "New",
  "Triaged",
  "Investigating",
  "Resolved",
] as const;
export const severities = [
  "Critical",
  "High",
  "Medium",
  "Low",
  "Unrated",
] as const;
export const owners = [
  "Maya Chen",
  "Alex Rivera",
  "Sam Patel",
  "Jordan Kim",
  "Triage Agent",
  "Diagnostics Agent",
];
export const metrics = ["CPU", "Memory", "Latency"] as const;
export const Status = Schema.Literals(statuses);
export type Status = typeof Status.Type;
export const resolutions = [
  "Fixed",
  "Expected behavior",
  "False positive",
  "Duplicate",
  "Self-recovered",
  "Other",
  "Unspecified",
] as const;
export const Resolution = Schema.Literals(resolutions);
export type Resolution = typeof Resolution.Type;
export const Severity = Schema.Literals(severities);
export type Severity = typeof Severity.Type;
export const Metric = Schema.Literals(metrics);
export type Metric = typeof Metric.Type;
export const units = { CPU: "%", Memory: "%", Latency: " ms" };

const reading = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
const text = Schema.String.check(Schema.isPattern(/\S/));
export const Condition = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["above", "below", "increase", "decrease"]),
    metric: Metric,
    value: reading,
  }).check(
    Schema.makeFilter(
      ({ kind, metric, value }) => {
        switch (kind) {
          case "above":
            return metric === "Latency" || value < 100;
          case "below":
            return value > 0 && (metric === "Latency" || value <= 100);
          case "increase":
            return value > 0;
          case "decrease":
            return value > 0 && value <= 100;
        }
      },
      { message: "Choose a threshold the metric can cross." },
    ),
  ),
  Schema.Struct({ kind: Schema.Literal("log"), pattern: text }),
]);
export type Condition = typeof Condition.Type;

const MetricReading = Schema.Struct({
  kind: Schema.Literal("metric"),
  metric: Metric,
  value: reading,
  previous: reading,
}).check(
  Schema.makeFilter(
    ({ metric, value, previous }) =>
      metric === "Latency" || (value <= 100 && previous <= 100),
    { message: "CPU and memory readings cannot exceed 100%." },
  ),
);

export const Observation = Schema.Struct({
  device: text,
  version: Schema.String,
  signal: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("log"), line: text }),
    MetricReading,
  ]),
});
export type Observation = typeof Observation.Type;

export const Rule = Schema.Struct({
  id: text,
  parentId: Schema.NullOr(text),
  autoResolve: Schema.NullOr(Resolution),
  name: text,
  enabled: Schema.Boolean,
  severity: Severity,
  condition: Condition,
});
export type Rule = typeof Rule.Type;

export const Incident = Schema.Struct({
  openingMetric: Schema.optionalKey(MetricReading),
  id: text,
  title: text,
  description: Schema.String,
  device: Schema.String,
  version: Schema.String,
  ruleId: Schema.NullOr(text),
  created: Schema.Finite,
  status: Status,
  resolution: Schema.NullOr(Resolution),
  severity: Severity,
  owner: Schema.String,
  history: Schema.Array(Schema.Struct({ at: Schema.Finite, text })),
});
export type Incident = typeof Incident.Type;

const Opening = Schema.Struct({
  incidentId: text,
  rootId: text,
  manualStatus: Schema.Boolean,
  manualSeverity: Schema.Boolean,
});
type Opening = typeof Opening.Type;
const Event = Schema.Struct({
  at: Schema.Finite,
  observation: Observation,
  openings: Schema.Array(Opening),
});
type Event = typeof Event.Type;
const Sample = Schema.Struct({
  at: Schema.Finite,
  observation: Observation,
  incidentIds: Schema.Array(Schema.String),
});
export const sampleLimit = 2000;
export const Finding = Schema.Struct({
  incident: Schema.String,
  title: text,
  body: text,
  scope: text,
  filters: Schema.Record(Schema.String, Schema.String),
  revision: Schema.Int,
});
export type Finding = typeof Finding.Type;
const Pin = Schema.Struct({
  ...Finding.fields,
  id: Schema.Int,
  at: Schema.Finite,
  note: Schema.String,
});
export const ViewSpec = Schema.Struct({
  page: Schema.Literals(["inbox", "telemetry"]),
  name: Schema.String,
  filters: Schema.Record(Schema.String, Schema.String),
});
export const Workspace = Schema.Struct({
  views: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...ViewSpec.fields, id: Schema.Int })),
  ),
  pins: Schema.optionalKey(Schema.Array(Pin)),
  incidents: Schema.Array(Incident),
  rules: Schema.Array(Rule),
  recent: Schema.Array(Event),
  samples: Schema.optionalKey(Schema.Array(Sample)),
});
export type Workspace = typeof Workspace.Type;

export function telemetry(
  workspace: Workspace,
): readonly (typeof Sample.Type)[] {
  // Older snapshots only retained the rule matcher's short context window.
  return (
    workspace.samples ??
    workspace.recent
      .toSorted((a, b) => a.at - b.at)
      .slice(-sampleLimit)
      .map(({ at, observation, openings }) => ({
        at,
        observation,
        incidentIds: openings.map((o) => o.incidentId),
      }))
  );
}

export const contextMinutes = 10;
const windowMs = contextMinutes * 60_000;

export function lineage(rules: readonly Rule[], id: string): readonly Rule[] {
  const path: Rule[] = [];
  let next: string | null = id;
  while (next !== null) {
    const rule = rules.find((r) => r.id === next);
    if (!rule || path.includes(rule)) return [];
    path.unshift(rule);
    next = rule.parentId;
  }
  return path;
}

export function describe(condition: Condition): string {
  if (condition.kind === "log") return `Log contains “${condition.pattern}”`;
  const { kind, metric, value } = condition;
  if (kind === "above" || kind === "below")
    return `${metric} ${kind} ${value}${units[metric]}`;
  return `${metric} ${kind} of at least ${value}%`;
}

export function matches(
  condition: Condition,
  signal: Observation["signal"],
): boolean {
  if (condition.kind === "log") {
    return (
      signal.kind === "log" &&
      signal.line.toLowerCase().includes(condition.pattern.toLowerCase())
    );
  }
  if (signal.kind !== "metric" || signal.metric !== condition.metric)
    return false;
  const { value, previous } = signal;
  switch (condition.kind) {
    case "above":
      return value > condition.value;
    case "below":
      return value < condition.value;
    case "increase":
    case "decrease": {
      if (previous === 0) return false;
      const delta =
        condition.kind === "increase" ? value - previous : previous - value;
      // Decimal readings can land one rounding step below an exact boundary.
      const ratio = delta / previous;
      const tolerance = Number.EPSILON * Math.max(1, ratio);
      return delta > 0 && ratio + tolerance >= condition.value / 100;
    }
  }
}

function nextNumber(incidents: readonly Incident[]) {
  return (
    incidents.reduce((max, incident) => {
      const suffix = /^INC-(\d+)$/.exec(incident.id)?.[1];
      return Math.max(max, Number(suffix ?? 0));
    }, 1000) + 1
  );
}

export function report(
  workspace: Workspace,
  fields: Pick<
    Incident,
    "title" | "description" | "device" | "version" | "severity" | "owner"
  >,
  now: number,
): Workspace {
  const incident: Incident = {
    ...fields,
    id: `INC-${nextNumber(workspace.incidents)}`,
    ruleId: null,
    created: now,
    status: "New",
    resolution: null,
    history: [
      {
        at: now,
        text: fields.owner
          ? `Reported manually and assigned to ${fields.owner}`
          : "Reported manually",
      },
    ],
  };
  return { ...workspace, incidents: [incident, ...workspace.incidents] };
}

type Match = { rule: Rule; event: Event };
type Branch = readonly [Match, ...Match[]];

function stronger(a: Branch, b: Branch) {
  const left = a[0].rule;
  const right = b[0].rule;
  return (
    severities.indexOf(left.severity) - severities.indexOf(right.severity) ||
    b.length - a.length ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

// Keep only matching leaves. A child can deliberately lower its parent's severity.
function classify(
  rules: readonly Rule[],
  root: Match,
  recent: readonly Event[],
): Branch {
  const nearby = recent.filter(
    (e) =>
      e.observation.device === root.event.observation.device &&
      Math.abs(e.at - root.event.at) <= windowMs,
  );
  function visit(branch: Branch): Branch {
    const children: Branch[] = [];
    for (const rule of rules) {
      if (!rule.enabled || rule.parentId !== branch[0].rule.id) continue;
      const event = nearby.find((e) =>
        matches(rule.condition, e.observation.signal),
      );
      if (event) children.push(visit([{ rule, event }, ...branch]));
    }
    return children.sort(stronger)[0] ?? branch;
  }
  return visit([root]);
}

function evidence({ rule, event }: Match) {
  const { signal } = event.observation;
  const reading =
    signal.kind === "log"
      ? signal.line
      : `${signal.metric} measured ${signal.value}${units[signal.metric]}. Previous reading was ${signal.previous}${units[signal.metric]}.`;
  return `${rule.name} · ${describe(rule.condition)}\n${new Date(event.at).toISOString()} · ${reading}`;
}

function detection(branch: Branch, id: string): Incident {
  const { rule } = branch[0];
  const root = branch.at(-1)!;
  const { device, version, signal } = root.event.observation;
  const created = root.event.at;
  return {
    id,
    ...(signal.kind === "metric" && { openingMetric: signal }),
    device,
    version,
    created,
    owner: "",
    ruleId: rule.id,
    title: rule.name,
    severity: rule.severity,
    status: rule.autoResolve ? "Resolved" : "New",
    resolution: rule.autoResolve,
    description: branch.toReversed().map(evidence).join("\n\n"),
    history: [
      {
        at: created,
        text: rule.autoResolve
          ? `Automatically resolved as ${rule.autoResolve} by ${rule.name}`
          : `Opened by ${rule.name}`,
      },
    ],
  };
}

function reclassify(
  incident: Incident,
  opening: Opening,
  branch: Branch,
  now: number,
): Incident {
  const rule = branch[0].rule;
  if (rule.id === incident.ruleId) return incident;
  const escalation =
    severities.indexOf(rule.severity) < severities.indexOf(incident.severity);
  const manual = opening.manualSeverity || opening.manualStatus;
  const severity = manual && !escalation ? incident.severity : rule.severity;
  const reopen =
    incident.status === "Resolved" &&
    !rule.autoResolve &&
    (!opening.manualStatus || escalation);
  const keepStatus = manual && !reopen;
  const resolution = keepStatus ? incident.resolution : rule.autoResolve;
  const status = keepStatus ? incident.status : resolution ? "Resolved" : "New";
  const changes = [`Reclassified from ${incident.title} to ${rule.name}`];
  if (severity !== incident.severity)
    changes.push(`Severity changed from ${incident.severity} to ${severity}`);
  if (resolution !== incident.resolution)
    changes.push(
      resolution
        ? `Automatically resolved as ${resolution}`
        : `Reopened after new evidence. Previous resolution was ${incident.resolution}`,
    );
  return {
    ...incident,
    ruleId: rule.id,
    title: rule.name,
    status,
    resolution,
    severity,
    description: [
      incident.description,
      ...branch.toReversed().slice(1).map(evidence),
    ].join("\n\n"),
    history: [{ at: now, text: changes.join("\n") }, ...incident.history],
  };
}

export function ingest(
  workspace: Workspace,
  observation: Observation,
  now: number,
): Workspace {
  const { rules } = workspace;
  const openings: Opening[] = [];
  const event: Event = { at: now, observation, openings };
  // A signal ten minutes before a root can still matter ten minutes after it.
  const recent = [
    ...workspace.recent.filter((e) => now - e.at <= 2 * windowMs),
    event,
  ];
  const updates = new Map<string, { opening: Opening; branch: Branch }>();
  for (const rootEvent of recent) {
    if (
      rootEvent.observation.device !== observation.device ||
      Math.abs(now - rootEvent.at) > windowMs
    )
      continue;
    for (const opening of rootEvent.openings) {
      const rule = rules.find(
        (r) => r.id === opening.rootId && !r.parentId && r.enabled,
      );
      if (!rule) continue;
      const branch = classify(rules, { rule, event: rootEvent }, recent);
      if (branch.some((m) => m.event === event))
        updates.set(opening.incidentId, { opening, branch });
    }
  }
  const incidentIds: string[] = [];
  const incidents = workspace.incidents.map((incident) => {
    const update = updates.get(incident.id);
    if (!update) return incident;
    const next = reclassify(incident, update.opening, update.branch, now);
    if (next.ruleId !== incident.ruleId) incidentIds.push(incident.id);
    return next;
  });
  let number = nextNumber(incidents);
  for (const rule of rules) {
    if (
      !rule.enabled ||
      rule.parentId !== null ||
      !matches(rule.condition, observation.signal)
    )
      continue;
    const id = `INC-${number++}`;
    const branch = classify(rules, { rule, event }, recent);
    incidents.unshift(detection(branch, id));
    incidentIds.push(id);
    openings.push({
      incidentId: id,
      rootId: rule.id,
      manualStatus: false,
      manualSeverity: false,
    });
  }
  const previous = telemetry(workspace);
  const samples = [...previous, { at: now, observation, incidentIds }];
  if ((previous.at(-1)?.at ?? now) > now) samples.sort((a, b) => a.at - b.at);
  return {
    ...workspace,
    rules,
    incidents,
    recent,
    samples: samples.slice(-sampleLimit),
  };
}

export function triage(
  workspace: Workspace,
  ids: readonly string[],
  patch: Partial<
    Pick<Incident, "status" | "severity" | "owner" | "resolution">
  >,
  note: string,
  now: number,
): Workspace {
  const selected = new Set(ids);
  const changedStatus = new Set<string>();
  const changedSeverity = new Set<string>();
  const incidents = workspace.incidents.map((incident) => {
    if (!selected.has(incident.id)) return incident;
    const status = patch.resolution
      ? "Resolved"
      : (patch.status ?? incident.status);
    const resolution =
      status === "Resolved"
        ? (patch.resolution ?? incident.resolution ?? "Unspecified")
        : null;
    const updated = { ...incident, ...patch, status, resolution };
    if (status !== incident.status || resolution !== incident.resolution)
      changedStatus.add(incident.id);
    if (updated.severity !== incident.severity)
      changedSeverity.add(incident.id);
    const changes: string[] = [];
    if (updated.status !== incident.status)
      changes.push(
        `Status changed from ${incident.status} to ${updated.status}`,
      );
    if (resolution !== incident.resolution && resolution)
      changes.push(`Resolution set to ${resolution}`);
    if (updated.severity !== incident.severity)
      changes.push(
        `Severity changed from ${incident.severity} to ${updated.severity}`,
      );
    if (updated.owner !== incident.owner)
      changes.push(
        `Owner changed from ${incident.owner || "Unassigned"} to ${updated.owner || "Unassigned"}`,
      );
    if (note.trim()) changes.push(note.trim());
    if (!changes.length) return incident;
    return {
      ...updated,
      history: [{ at: now, text: changes.join("\n") }, ...incident.history],
    };
  });
  const recent = workspace.recent.map((event) => ({
    ...event,
    openings: event.openings.map((opening) => ({
      ...opening,
      manualStatus:
        opening.manualStatus || changedStatus.has(opening.incidentId),
      manualSeverity:
        opening.manualSeverity || changedSeverity.has(opening.incidentId),
    })),
  }));
  return { ...workspace, incidents, recent };
}
