import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  Compute,
  Q,
  Scalar,
  duckdbCapabilities,
  postgresCapabilities,
} from "@effective-analytics/query";
import { makeClient } from "@effective-analytics/query/duckdb";
import { exportRead } from "@effective-analytics/query/substrait";
import {
  source,
  Scores,
  report,
  summary,
  ranked,
  restricted,
  minimum,
  table,
  options,
} from "./substrait-fixture.js";
import { makeDatabase } from "./database.js";

test("bound plans are deterministic, carry ordered schemas and omit argument values from the explanation", async () => {
  const run = (minimum: number) =>
    Effect.runPromise(exportRead(report, { ...options, input: { minimum } }));
  const a = await run(5);
  const b = await run(8);
  assert.deepEqual(await run(5), a);
  assert.notDeepEqual(a.bytes, b.bytes);
  assert.deepEqual(a.explanation, b.explanation);
  assert.deepEqual(
    a.sources[0]?.fields.map((f) => f.name),
    ["id", "score", "extra"],
  );
  assert.deepEqual(a.output, [
    { name: "points", type: "i32", nullable: true },
    { name: "player", type: "i32", nullable: false },
  ]);
  assert.equal(a.explanation.bindings[0]?.relation, "Scores");
  assert.equal(a.explanation.parameters[0]?.name, "minimum");
});

test("parameter identity and provider-only inputs survive resolution", async () => {
  const twice = Q.where(restricted, (r) => Q.gt(r.id, minimum));
  let reads = 0;
  const plan = await Effect.runPromise(
    exportRead(twice, {
      ...options,
      input: {
        get minimum() {
          reads++;
          return 1;
        },
      },
    }),
  );
  assert.equal(reads, 1);
  assert.equal(plan.explanation.parameters.length, 1);
  const conflict = Q.where(restricted, (r) =>
    Q.gt(r.id, Q.param("minimum", Scalar.int4)),
  );
  const error = await Effect.runPromise(
    Effect.flip(exportRead(conflict, options)),
  );
  assert.equal(error.reason, "ParameterConflict");
  for (const bad of [NaN, 2 ** 31, 1.2]) {
    const failure = await Effect.runPromise(
      Effect.flip(
        exportRead(restricted, { ...options, input: { minimum: bad } }),
      ),
    );
    assert.equal(failure.reason, "Input");
  }
});

test("reject unsupported reads with paths before touching inputs", async () => {
  const custom = Q.source("games", ["main", "scores"], {
    x: Scalar.make("int4", Scalar.int4.schema, "int4"),
  });
  const keyed = Q.source("games", ["main", "scores"], source.fields, [["id"]]);
  let deep = table;
  for (let i = 0; i < 35; i++) deep = Q.where(deep, (r) => Q.eq(r.id, i));
  const filtered = Q.where(table, (r) => Q.gt(r.id, minimum));
  let nested = Q.groupCount(filtered, () => ({}), "n");
  for (let i = 1; i < 20; i++) nested = Q.groupCount(nested, () => ({}), "n");
  const input = {
    get minimum(): number {
      throw new Error("unexpected input read");
    },
  };
  for (const q of [
    Q.table(custom),
    Q.table(keyed),
    deep,
    nested,
    Q.distinct(report),
    Q.select(restricted, (r) => ({
      x: Q.divide(r.id, Q.literal(Scalar.int4, 0)),
    })),
    Q.values({ id: Scalar.int4 }, []),
  ]) {
    const err = await Effect.runPromise(
      Effect.flip(
        exportRead(q, {
          ...options,
          input,
          sources: [
            ...options.sources,
            { source: custom, name: "custom" },
            { source: keyed, name: "keyed" },
          ],
        }),
      ),
    );
    assert.equal(err._tag, "PlanningError");
    assert.equal(err.reason, "UnsupportedFeature");
    assert.ok(err.path.length);
  }
  for (const sources of [[], [...options.sources, ...options.sources]]) {
    const err = await Effect.runPromise(
      Effect.flip(exportRead(report, { ...options, sources })),
    );
    assert.equal(err.reason, "IncompatibleSource");
  }
  const negative = Q.take(table, Q.literal(Scalar.int4, -1));
  const error = await Effect.runPromise(
    Effect.flip(exportRead(negative, options)),
  );
  assert.equal(error.reason, "Input");
  assert.equal(error._tag, "ExecutionError");
  assert.equal(error.parameter, undefined);
});

test("unsupported sort keys, limits and measures retain their paths", async () => {
  const sorted = Q.orderBy(table, (r) => [
    Q.asc(r.id),
    Q.desc(Q.isNull(r.score)),
  ]);
  const limited = Q.take(table, Q.literal(Scalar.int8, 1n));
  const grouped = Q.aggregate(
    table,
    () => ({}),
    ({ rows }) => ({ best: rows.max((r) => r.score) }),
  );
  for (const [query, path] of [
    [sorted, ["Order", "1"]],
    [limited, ["Take", "limit"]],
    [grouped, ["Aggregate", "best"]],
  ] as const) {
    const error = await Effect.runPromise(
      Effect.flip(exportRead(query, options)),
    );
    assert.equal(error._tag, "PlanningError");
    assert.equal(error.reason, "UnsupportedFeature");
    assert.deepEqual(error.path, path);
  }
});

test("negative limits retain the parameter name even when shared with a filter", async () => {
  const limit = Q.param("limit", Scalar.int4);
  const filtered = Q.where(table, (r) => Q.gt(r.score, limit));
  for (const q of [Q.take(table, limit), Q.take(filtered, limit)]) {
    const error = await Effect.runPromise(
      Effect.flip(exportRead(q, { ...options, input: { limit: -1 } })),
    );
    assert.equal(error._tag, "ExecutionError");
    assert.equal(error.reason, "Input");
    assert.equal(error.parameter, "limit");
  }
});

test("untyped writes, open reads and escaped columns cannot produce plans", async () => {
  // @ts-expect-error Verify the runtime boundary for a JavaScript caller.
  const write = exportRead(Q.insertInto(source, table), options);
  // @ts-expect-error Verify unresolved logical reads at runtime.
  const open = exportRead(Q.from(Scores), options);
  assert.equal(
    (await Effect.runPromise(Effect.flip(write))).reason,
    "UnsupportedFeature",
  );
  assert.equal(
    (await Effect.runPromise(Effect.flip(open))).reason,
    "UnresolvedRelation",
  );
  let outside = Q.literal(Scalar.int4, 0);
  Q.select(table, (r) => {
    outside = r.id;
    return r;
  });
  const escaped = Q.where(table, (r) => Q.gt(r.id, outside));
  const error = await Effect.runPromise(
    Effect.flip(exportRead(escaped, options)),
  );
  assert.equal(error.reason, "ScopeEscape");
  assert.equal(error._tag, "PlanningError");
  assert.deepEqual(error.path, ["Where", "predicate", "gt", "1"]);
});

for (const dialect of ["duckdb", "postgres"] as const) {
  test(dialect + " agrees with the consumer fixture", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const sql =
            dialect === "duckdb"
              ? yield* makeClient()
              : (yield* makeDatabase).sql;
          const database = dialect === "duckdb" ? "memory" : "postgres";
          const compute = Compute.make(sql, {
            database,
            target: {
              id: "local",
              dialect,
              access: "read-only",
              domains: [{ domain: "games", database }],
              capabilities:
                dialect === "duckdb"
                  ? duckdbCapabilities
                  : postgresCapabilities,
            },
          });
          if (dialect === "postgres") yield* sql.unsafe("create schema main");
          yield* sql.unsafe(
            "create table main.scores(id integer not null, score integer, extra integer not null)",
          );
          yield* sql.unsafe(
            "insert into main.scores values (1,5,0),(2,9,0),(2,9,0),(3,null,0),(4,8,0)",
          );
          const first = table.pipe(
            Q.orderBy((r) => [Q.desc(r.score)]),
            Q.take(Q.literal(Scalar.int4, 1)),
          );
          const filtered = Q.where(first, (r) => Q.gt(r.score, minimum));
          for (const [query, ordering, cardinality] of [
            [report, "none", "unbounded"],
            [summary, "none", "exactly-one"],
            [ranked, "total", "unbounded"],
            [Q.orderBy(ranked, () => []), "total", "unbounded"],
            [filtered, "total", "at-most-one"],
          ] as const) {
            const plan = yield* compute.plan(query);
            const artifact = yield* exportRead(query, options);
            const { bindings, parameters } = plan.explanation;
            assert.equal(plan.explanation.ordering, ordering);
            assert.equal(plan.explanation.cardinality, cardinality);
            assert.deepEqual(artifact.explanation, {
              bindings,
              parameters,
              ordering,
              cardinality,
            });
          }
          for (const threshold of [5, 8]) {
            const rows = yield* compute.run(report, { minimum: threshold });
            const pair = { points: 9, player: 2 };
            assert.deepEqual(
              [...rows].sort((a, b) => a.player - b.player),
              threshold === 5
                ? [pair, pair, { points: 8, player: 4 }]
                : [pair, pair],
            );
          }
          assert.deepEqual(yield* compute.run(summary), [
            { n: 5n, present: 4n },
          ]);
          assert.deepEqual(yield* compute.run(ranked), [
            { score: 9, n: 2n },
            { score: 5, n: 1n },
            { score: 8, n: 1n },
          ]);
        }),
      ),
    ),
  );
}
