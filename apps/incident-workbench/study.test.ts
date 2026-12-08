import { eventSequence } from "./sequence";
import { logFilters } from "./log-filters";
import { test } from "node:test";
import assert from "node:assert/strict";
import { seed } from "./seed";
import { commit, readSnapshot } from "./changes";
import { study, capture, total } from "./study";
import { rankPatterns } from "./patterns";
import { check, hypotheses } from "./hypotheses";
import { recording } from "./recording";

const w = seed(Date.UTC(2026, 11, 8, 14, 10));
test("the fleet recording offers real selectable series, gaps and weighted log coverage", () => {
  const s = study(w, { incident: "INC-1113", scope: "all" });
  assert.equal(s.deviceCount, 120);
  assert.ok(s.signals.length >= 80);
  assert.ok(new Set(s.logs.map((l) => l.pattern)).size >= 160);
  assert.ok(total(s.logs, s.start, s.end) > 20_000_000);
  for (const metric of s.signals) {
    const rows = s.series(metric.name);
    assert.equal(new Set(rows.map((r) => r.device)).size, 120, metric.name);
    assert.ok(rows.every((r) => Number.isFinite(r.value)));
  }
  assert.ok(s.series("Temperature").length < s.series("Memory").length);
  assert.equal(
    study(w, {
      incident: "INC-1113",
      tracks: s.signals.map((m) => m.name).join(","),
    }).tracks.length,
    10,
  );
});
test("lookback exposes a rare configuration event and a stable template retains changed values", () => {
  const s = study(w, { incident: "INC-1113" }),
    expanded = study(w, { incident: "INC-1113", lookback: "2" });
  assert.equal(expanded.from, s.from);
  assert.equal(expanded.baselineFrom, s.baselineFrom);
  const name = "Connection pool configuration";
  const ranked = rankPatterns(s);
  assert.ok(!ranked.visible.some((p) => p.name === name));
  assert.ok(ranked.muted.length);
  assert.match(
    ranked.visible.find((p) => p.name === "Pool settings")!.reason,
    /New field value/,
  );
  const config = rankPatterns(expanded).visible.find((p) => p.name === name)!;
  assert.equal(config.context, 8);
  assert.equal(config.count, 0);
  assert.equal(config.first.fields.limit, "8");
  assert.equal(config.first.fields.previous, "32");
  assert.equal(
    rankPatterns(study(w, { incident: "INC-1113", order: "volume" })).visible[0]
      ?.name,
    "Sample accepted",
  );
});
test("checks depend on measured timing and refuse an unsupported explanation", () => {
  const s = study(w, { incident: "INC-1113" });
  assert.equal(s.deviceCount, 8);
  assert.equal(s.peerCount, 112);
  assert.deepEqual(
    hypotheses.map((h) => check(s, h.id).title),
    [
      "Supports the pool hypothesis",
      "Weakened as an initial cause",
      "Later symptom or amplifier",
    ],
  );
  for (const filters of [
    { scope: "peers" },
    { to: String(s.baselineTo), from: String(s.start) },
  ])
    for (const h of hypotheses)
      assert.equal(
        check(study(w, { ...filters, incident: "INC-1113" }), h.id).title,
        "Insufficient evidence",
      );
});
test("pins preserve the absolute query and values through ingest, annotation and reload", () => {
  const s = study(w, {
    incident: "INC-1113",
    lookback: "2",
    pattern: "Connection pool configuration",
  });
  const finding = capture(s, 0, "Capacity", "32 → 8");
  let snapshot = commit(
    { workspace: w, revision: 0 },
    { kind: "pin", finding },
    1,
  );
  snapshot = commit(
    snapshot,
    { kind: "annotate", id: 1, note: "Check rollout timing" },
    2,
  );
  snapshot = commit(
    snapshot,
    {
      kind: "observe",
      observation: {
        device: "other",
        version: "1",
        signal: { kind: "log", line: "heartbeat" },
      },
    },
    Date.now(),
  );
  const pin = readSnapshot(JSON.parse(JSON.stringify(snapshot))).workspace
    .pins![0]!;
  assert.equal(pin.body, "32 → 8");
  assert.equal(pin.note, "Check rollout timing");
  const restored = study(snapshot.workspace, pin.filters);
  assert.equal(restored.contextFrom, s.contextFrom);
  assert.equal(restored.pattern, s.pattern);
  assert.deepEqual(
    commit(snapshot, { kind: "unpin", id: 1 }, 3).workspace.pins,
    [],
  );
});
test("ordinary workspaces never acquire the generated recording", () => {
  const workspace = { incidents: [], rules: [], recent: [] };
  const data = recording(workspace);
  assert.equal(data.synthetic, false);
  assert.equal(data.logs.length, 0);
  assert.equal(data.signals.length, 0);
});

test("log filters count only matching records and combine alternatives within a field", () => {
  const s = study(w, { incident: "INC-1113", lookback: "2" });
  const one = logFilters({}).toggle("Device", "edge-fra-02");
  const config = (f: Record<string, string>) =>
    rankPatterns({ ...s, filters: f }).visible.find(
      (p) => p.name === "Connection pool configuration",
    );
  assert.equal(config(one)?.context, 1);
  const other = config({})!.active.find(
    (l) => l.device !== "edge-fra-02",
  )!.device;
  const two = logFilters(one).toggle("Device", other);
  assert.equal(config(two)?.context, 2);
  assert.equal(
    config(logFilters(two).toggle("Device", other, true))?.context,
    1,
  );
  assert.equal(
    config({
      ...two,
      logSearch: 'level:info "pool configuration" -previous=32',
    }),
    undefined,
  );
  assert.equal(
    config({ ...two, logSearch: 'level:info "pool configuration" limit=8' })
      ?.context,
    2,
  );
  assert.equal(config(logFilters(two).toggle("limit", "8", true)), undefined);
  assert.equal(config({ level: "ERROR" }), undefined);
});

test("the fleet recording works without a ticket or device, and a submissions window excludes generated data", () => {
  const anchor = recording(w).anchor!;
  const fleet = study(w, {
    incident: "",
    source: "recording",
    center: String(anchor),
  });
  assert.equal(fleet.ticket, undefined);
  assert.equal(fleet.opened, undefined);
  assert.equal(fleet.deviceCount, 120);
  assert.equal(fleet.selected, "all");
  assert.equal(fleet.baselineTo, fleet.from);
  assert.ok(
    rankPatterns(fleet).visible.some(
      (p) => p.name === "Collector request timeout",
    ),
  );
  const submitted = study(w, {
    incident: "",
    source: "records",
    windowStart: String(anchor - 60000),
    windowEnd: String(anchor + 60000),
  });
  assert.equal(submitted.pivot, anchor);
  assert.equal(submitted.synthetic, false);
  assert.equal(submitted.start, anchor - 60000);
  assert.equal(submitted.end, anchor + 60000);
  assert.ok(submitted.readings.length);
  assert.ok(
    [...submitted.readings, ...submitted.logs].every(
      (r) => !r.synthetic && r.at >= submitted.start && r.at < submitted.end,
    ),
  );
});

test("sequence respects log filters and distinguishes simultaneous events from earlier ones", () => {
  const incident = "INC-1113";
  const s = study(w, { incident });
  const result = eventSequence(s);
  const latency = result.events.find((e) => e.name === "Latency")!;
  assert.equal(latency.at, s.onset);
  assert.equal(
    result.events.find((e) => e.name === "Upload retried")?.at,
    latency.at,
  );
  assert.equal(
    result.events.filter((e) => e.kind === "log" && e.at < latency.at).length,
    3,
  );
  assert.equal(
    result.events.find((e) => e.name === "Connection pool configuration")?.at,
    latency.at - 20000,
  );
  assert.deepEqual(
    result.events.map((e) => e.at),
    result.events.map((e) => e.at).sort((a, b) => a - b),
  );
  const filtered = eventSequence(
    study(w, { incident, logSearch: "nonexistent" }),
  );
  assert.deepEqual(
    filtered.events,
    result.events.filter((e) => e.kind !== "log"),
  );
});

test("a single baseline interval or overlapping windows cannot establish a rise", () => {
  const sparse = study(w, { incident: "INC-1112" });
  assert.equal(sparse.onset, undefined);
  assert.equal(eventSequence(sparse).sparse, true);
  const s = study(w, { incident: "INC-1113" });
  const overlap = study(w, {
    incident: "INC-1113",
    baselineTo: String(s.from + 1000),
  });
  assert.equal(overlap.onset, undefined);
  assert.ok(eventSequence(overlap).events.every((e) => e.kind !== "rise"));
});
