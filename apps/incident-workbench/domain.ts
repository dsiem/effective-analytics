import { PipelineCheck } from "./pipeline-evidence.ts";
import { Schema } from "effect";
import { Outcome } from "./rule-results.ts";
import { Conclusion } from "./conclusion.ts";
import { Thread } from "./discussion.ts";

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
export const responders = [
  "Maya Chen",
  "Alex Rivera",
  "Sam Patel",
  "Jordan Kim",
] as const;
export const owners = [...responders, "Triage Agent", "Diagnostics Agent"];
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

const ruleFields = {
  id: text,
  parentId: Schema.NullOr(text),
  autoResolve: Schema.NullOr(Resolution),
  name: text,
  enabled: Schema.Boolean,
  severity: Severity,
};
export const LegacyRule = Schema.Struct({
  ...ruleFields,
  condition: Condition,
});
export const Rule = Schema.Struct({
  ...ruleFields,
  description: text,
  referenceSql: Schema.NullOr(text),
  condition: Schema.NullOr(Condition),
}).check(
  Schema.makeFilter((r) => !r.condition || r.referenceSql !== null, {
    message: "A demo matcher needs reference SQL.",
  }),
);
export type Rule = typeof Rule.Type;

export const Sample = Schema.Struct({
  at: Schema.Finite,
  observation: Observation,
  incidentIds: Schema.Array(Schema.String),
});
export type Sample = typeof Sample.Type;

export const ReviewCheck = Schema.Struct({
  baseline: Schema.NullOr(Schema.Int),
  exampleId: Schema.optionalKey(Schema.Int),
  outcome: Outcome,
});
export type ReviewCheck = typeof ReviewCheck.Type;
export const ReviewAction = Schema.Literals(["submit", "changes", "publish"]);
const Review = Schema.Struct({
  check: Schema.optionalKey(
    Schema.Struct({
      ...ReviewCheck.fields,
      samples: Schema.optionalKey(Schema.Array(Sample)),
    }),
  ),
  action: ReviewAction,
  at: Schema.Finite,
  note: Schema.String,
  reviewer: Schema.String,
});
const FamilyVersion = Schema.Struct({
  number: Schema.Int,
  at: Schema.NullOr(Schema.Finite),
  rules: Schema.Array(Rule),
  reviews: Schema.Array(Review),
  published: Schema.Boolean,
});
export type FamilyVersion = typeof FamilyVersion.Type;

// Only archived versions need a copy of the rules. Workspace.rules holds the latest definitions.
const FamilyHistory = Schema.Struct({
  rootId: text,
  past: Schema.Array(FamilyVersion),
  at: Schema.Finite,
  reviews: Schema.Array(Review),
});

const identifier = text.check(Schema.isTrimmed());
export const DetectionSource = Schema.Struct({
  pipeline: identifier,
  sourceId: identifier,
  jobRevision: identifier,
  familyVersion: Schema.Int.check(Schema.isGreaterThan(0)),
});

export const Incident = Schema.Struct({
  detection: Schema.optionalKey(DetectionSource),
  conclusion: Schema.optionalKey(
    Schema.Struct({ revision: Schema.Int, value: Conclusion }),
  ),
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
  history: Schema.Array(
    Schema.Struct({
      at: Schema.Finite,
      text,
      actor: Schema.optionalKey(text),
      detectionUpdateId: Schema.optionalKey(identifier),
    }),
  ),
});
export type Incident = typeof Incident.Type;

const Opening = Schema.Struct({
  incidentId: text,
  rootId: text,
  familyVersion: Schema.optionalKey(Schema.Int),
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
export const Pin = Schema.Struct({
  ...Finding.fields,
  id: Schema.Int,
  at: Schema.Finite,
  note: Schema.String,
});
export type Pin = typeof Pin.Type;
export const RuleExampleInput = Schema.Struct({
  name: text,
  incident: Schema.String,
  filters: Schema.Record(Schema.String, Schema.String),
  notes: Schema.String,
  pins: Schema.Array(Pin),
  revision: Schema.Int,
  samples: Schema.Array(Sample),
  expected: Schema.Array(
    Schema.Struct({ index: Schema.Int, match: Schema.Boolean }),
  ),
});
export type RuleExampleInput = typeof RuleExampleInput.Type;
export const RuleExample = Schema.Struct({
  ...RuleExampleInput.fields,
  id: Schema.Int,
  ruleId: text,
  version: Schema.Int,
  at: Schema.Finite,
});
export type RuleExample = typeof RuleExample.Type;
export const ViewSpec = Schema.Struct({
  responder: Schema.optionalKey(text),
  page: Schema.Literals(["inbox", "telemetry"]),
  name: Schema.String,
  filters: Schema.Record(Schema.String, Schema.String),
});
export const Release = Schema.Struct({
  pipeline: Schema.String,
  revision: Schema.String,
  evidence: Schema.String,
});
export const Implementation = Schema.Struct({
  id: Schema.String,
  version: Schema.Int,
  engineer: Schema.String,
  release: Schema.NullOr(Release),
});
const ImplementationRecord = Schema.Struct({
  ...Implementation.fields,
  at: Schema.Finite,
});

export const Workspace = Schema.Struct({
  threads: Schema.optionalKey(Schema.Array(Thread)),
  ruleExamples: Schema.optionalKey(Schema.Array(RuleExample)),
  views: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...ViewSpec.fields, id: Schema.Int })),
  ),
  pins: Schema.optionalKey(Schema.Array(Pin)),
  incidents: Schema.Array(Incident),
  rules: Schema.Array(Rule),
  pipelineChecks: Schema.optionalKey(Schema.Array(PipelineCheck)),
  implementations: Schema.optionalKey(Schema.Array(ImplementationRecord)),
  ruleHistory: Schema.optionalKey(Schema.Array(FamilyHistory)),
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

export function versions(w: Workspace, id: string): readonly FamilyVersion[] {
  return ruleHistory(w, id)?.versions ?? [];
}

export function ruleHistory(w: Workspace, id: string) {
  const root = lineage(w.rules, id)[0];
  if (!root) return undefined;
  return familyVersions(
    w,
    root.id,
    w.rules.filter((rule) => lineage(w.rules, rule.id)[0] === root),
  );
}

export function familyVersions(
  w: Workspace,
  rootId: string,
  rules: readonly Rule[],
) {
  const history = w.ruleHistory?.find((h) => h.rootId === rootId);
  const past = history?.past ?? [];
  const reviews = history?.reviews ?? [];
  // Workspaces created before review history ran their current definitions.
  const latest: FamilyVersion = {
    number: past.length + 1,
    at: history?.at ?? null,
    rules,
    reviews,
    published: !history || reviews.at(-1)?.action === "publish",
  };
  return { latest, versions: [...past, latest] };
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

export function nextNumber(incidents: readonly Incident[]) {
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
  actor?: string,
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
        ...(actor ? { actor } : {}),
        text: fields.owner
          ? `Reported manually and assigned to ${fields.owner}`
          : "Reported manually",
      },
    ],
  };
  return { ...workspace, incidents: [incident, ...workspace.incidents] };
}

type Task = Rule & { condition: Condition };
function implemented(rule: Rule): rule is Task {
  return rule.condition !== null;
}

export function publicationProblem(root: Rule): string | undefined {
  if (!root.referenceSql)
    return "Add reference SQL to the root rule before publishing.";
  return undefined;
}

function deployments(w: Workspace) {
  const enabled = new Set(w.rules.filter((r) => r.enabled).map((r) => r.id));
  const families = Map.groupBy(w.rules, (r) => lineage(w.rules, r.id)[0]?.id);
  const active = new Map<string, number>();
  const history = new Map<string, readonly FamilyVersion[]>();
  for (const [rootId, rules] of families) {
    if (!rootId) continue;
    const { versions: revisions } = familyVersions(w, rootId, rules);
    history.set(rootId, revisions);
    const published = revisions.findLast((v) => v.published);
    if (published) active.set(rootId, published.number);
  }
  function tasks(rootId: string, number: number) {
    const version = history.get(rootId)?.[number - 1];
    if (!version?.published) return [];
    return version.rules
      .filter(implemented)
      .filter((rule) => lineage(version.rules, rule.id).every(implemented))
      .map((rule) => ({
        ...rule,
        enabled: enabled.has(rule.id),
      }));
  }
  return { active, tasks };
}

export function liveRules(w: Workspace): readonly Rule[] {
  const { active, tasks } = deployments(w);
  return Array.from(active, ([id, number]) => tasks(id, number)).flat();
}

type Match = { rule: Task; event: Event };
type Branch = readonly [Match, ...Match[]];

export function compareClassification(
  left: Rule,
  leftDepth: number,
  right: Rule,
  rightDepth: number,
) {
  return (
    severities.indexOf(left.severity) - severities.indexOf(right.severity) ||
    rightDepth - leftDepth ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

// All subrules use the same window around the opening observation. Build it
// only if a child needs it, then reuse it across branches and matching roots.
function contextFor(root: Event, events: readonly Event[]) {
  let nearby: Event[] | undefined;
  return () =>
    (nearby ??= events.filter(
      (e) =>
        e.observation.device === root.observation.device &&
        Math.abs(e.at - root.at) <= windowMs,
    ));
}

// Keep only matching leaves. A child can deliberately lower its parent's severity.
function classify(
  tasks: Map<string | null, Task[]>,
  root: Match,
  nearby: () => readonly Event[],
  record?: (rule: Task) => void,
): Branch {
  function visit(branch: Branch): Branch {
    const children: Branch[] = [];
    record?.(branch[0].rule);
    for (const rule of tasks.get(branch[0].rule.id) ?? []) {
      const event = nearby().find((e) =>
        matches(rule.condition, e.observation.signal),
      );
      if (event) children.push(visit([{ rule, event }, ...branch]));
    }
    return (
      children.sort((a, b) =>
        compareClassification(a[0].rule, a.length, b[0].rule, b.length),
      )[0] ?? branch
    );
  }
  return visit([root]);
}

function rootMatches(rule: Task, event: Event) {
  return matches(rule.condition, event.observation.signal);
}

// Replay every configured task, including paused ones. Record hits before
// sibling precedence selects the single classification shown on a ticket.
export function pipelineMatches(workspace: Workspace): Map<string, number[]> {
  const rules = workspace.rules.filter(implemented);
  const tasks = Map.groupBy(rules, (rule) => rule.parentId);
  const hits = new Map<string, number[]>();
  function include(rule: Task) {
    hits.set(rule.id, []);
    for (const child of tasks.get(rule.id) ?? []) include(child);
  }
  const roots = tasks.get(null) ?? [];
  roots.forEach(include);
  const events = telemetry(workspace).map(({ at, observation }) => ({
    at,
    observation,
    openings: [],
  }));
  const devices = Map.groupBy(events, (event) => event.observation.device);
  events.forEach((event, id) => {
    const nearby = contextFor(event, devices.get(event.observation.device)!);
    for (const rule of roots) {
      if (rootMatches(rule, event))
        classify(tasks, { rule, event }, nearby, (hit) =>
          hits.get(hit.id)!.push(id),
        );
    }
  });
  return hits;
}

function evidence({ rule, event }: Match) {
  const { signal } = event.observation;
  const reading =
    signal.kind === "log"
      ? signal.line
      : `${signal.metric} measured ${signal.value}${units[signal.metric]}. Previous reading was ${signal.previous}${units[signal.metric]}.`;
  return `${rule.name} · ${describe(rule.condition)}\n${new Date(event.at).toISOString()} · ${reading}`;
}

function detection(
  branch: Branch,
  id: string,
  familyVersion: number,
): Incident {
  const { rule } = branch[0];
  const root = branch.at(-1)!;
  const { device, version, signal } = root.event.observation;
  const created = root.event.at;
  const source = `${root.rule.id} v${familyVersion}`;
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
    description: [
      ...branch.toReversed().map(evidence),
      `Rule family ${source}`,
    ].join("\n\n"),
    history: [
      {
        at: created,
        text: rule.autoResolve
          ? `Automatically resolved as ${rule.autoResolve} by ${rule.name} (${source})`
          : `Opened by ${rule.name} (${source})`,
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
  const changes = [
    `Reclassified from ${incident.title} to ${rule.name} (${opening.rootId} v${opening.familyVersion ?? 1})`,
  ];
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
  const deployed = deployments(workspace);
  const plans = new Map<string, Map<string | null, Task[]>>();
  function plan(rootId: string, number: number) {
    const key = `${rootId}:${number}`;
    const cached = plans.get(key);
    if (cached) return cached;
    const tasks = Map.groupBy(
      deployed.tasks(rootId, number).filter((r) => r.enabled),
      (r) => r.parentId,
    );
    plans.set(key, tasks);
    return tasks;
  }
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
    const nearby = contextFor(rootEvent, recent);
    for (const opening of rootEvent.openings) {
      const tasks = plan(opening.rootId, opening.familyVersion ?? 1);
      const rule = tasks.get(null)?.[0];
      if (!rule) continue;
      const branch = classify(tasks, { rule, event: rootEvent }, nearby);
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
  const nearby = contextFor(event, recent);
  for (const [rootId, familyVersion] of deployed.active) {
    const tasks = plan(rootId, familyVersion);
    const rule = tasks.get(null)?.[0];
    if (!rule || !rootMatches(rule, event)) continue;
    const id = `INC-${number++}`;
    const branch = classify(tasks, { rule, event }, nearby);
    incidents.unshift(detection(branch, id, familyVersion));
    incidentIds.push(id);
    openings.push({
      incidentId: id,
      rootId: rule.id,
      familyVersion,
      manualStatus: false,
      manualSeverity: false,
    });
  }
  const previous = telemetry(workspace);
  const samples = [...previous, { at: now, observation, incidentIds }];
  if ((previous.at(-1)?.at ?? now) > now) samples.sort((a, b) => a.at - b.at);
  return {
    ...workspace,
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
  actor?: string,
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
      history: [
        { at: now, ...(actor ? { actor } : {}), text: changes.join("\n") },
        ...incident.history,
      ],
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
