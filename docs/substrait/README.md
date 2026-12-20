# Effective Query → Substrait → DataFusion

The experimental [TypeScript exporter](../../packages/query/src/substrait.ts) turns a closed read into a binary Substrait 0.85.0 plan. It uses no SQL, database connection, Python installation or extra npm dependency. A consumer supplies the corresponding data. Python is only needed for the consumer examples and integration tests here.

## Export a read

After building the query package, run this from `packages/query` in an ES module. The example uses explicit physical declarations so the caller can map the very same source object to the batch registered in DataFusion.

```ts
import { writeFile } from "node:fs/promises";
import { Effect } from "effect";
import { Provider, Q, Scalar } from "@effective-analytics/query";
import { exportRead } from "@effective-analytics/query/substrait";

const source = Q.source("games", ["main", "scores"], {
  id: Scalar.int4,
  score: Scalar.nullable(Scalar.int4),
  extra: Scalar.int4,
});
const Scores = Q.relation("Scores", {
  score: source.fields.score,
  id: Scalar.int4,
  extra: Scalar.int4,
});
const report = Q.from(Scores).pipe(
  Q.where((r) => Q.gt(r.score, Q.param("minimum", Scalar.int4))),
  Q.select((r) => ({ points: r.score, player: r.id })),
  Q.provide(Provider.bind(Scores, Q.table(source))),
);

const { bytes, ...manifest } = await Effect.runPromise(
  exportRead(report, {
    profile: "datafusion-56",
    sources: [{ source, name: "scores" }],
    input: { minimum: 5 },
  }),
);
await writeFile("scores.bin", bytes);
console.log(manifest.output);
```

Keep the bytes private. They contain bound literals, including values supplied by providers. The manifest contains the ordered source and output schemas, profile, protocol version, and an explanation with origins and no argument values. Export once for each input. A plan grants no access rights. Only execute trusted plans over independently authorized data. Before execution, check the batch name, column order, types and nullability against the manifest and register that same snapshot. The [probe](probe.py) shows this check for one known fixture.

Each source has a literal `name` for the plan and a quoted `registrationName` for DataFusion Python. Pass the latter unchanged. DataFusion parses registration strings as SQL identifiers, so quoting the full name preserves case, dots and embedded double quotes.

```python
source = manifest["sources"][0]
ctx.register_record_batches(source["registrationName"], [[batch]])
```

## Run the consumers

From the repository root with the workspace built, run the following commands. Use [uv](https://docs.astral.sh/uv/) or the equivalent pinned Python packages in a virtual environment.

```sh
fixtures=$(mktemp -d)
(cd packages/query && node --import tsx test/export-substrait.ts "$fixtures")
uv run --no-project --python 3.14 --with datafusion==56.0.0 --with pyarrow==26.0.1 python docs/substrait/probe.py "$fixtures"
```

For the single example above pass `packages/query/scores.bin` instead of the directory. With no arguments the probe runs the hand-authored control plan. The fixture has physical columns `id, score, extra` and rows `(1,5,0), (2,9,0), (2,9,0), (3,null,0), (4,8,0)`. Expect two copies of `(9,2)` and one `(8,4)` for the threshold 5. The first result column is nullable. The second is required.

The [separate CI job](../../.github/workflows/ci.yml) runs the same TypeScript output through the [DataFusion consumer](https://datafusion.apache.org/python/autoapi/datafusion/substrait/index.html). It checks schemas and row counts including duplicates, ordered results for sorted fixtures, and empty batches. The [SQL tests](../../packages/query/test/substrait.test.ts) exercise the report on DuckDB and embedded PostgreSQL.

## Compatibility

| Operation          | `datafusion-56`                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source             | One explicitly mapped named batch with built-in int4 or nullable int4 fields and no unverified physical key declarations                                                              |
| Providers          | Scoped `Q.from` and `Q.provide`, including hidden or reordered fields and provider-only parameters. Nullability must match                                                            |
| Filters            | One int4 comparison per `Q.where` using `eq`, `ne`, `gt`, `gte`, `lt` or `lte`. Arguments can be fields, typed literals or bound parameters. Null comparison results are filtered out |
| Projections        | Column selection, aliases and reordering                                                                                                                                              |
| Aggregates         | Global counts, grouped counts and count of non-null field values. Counts return required i64. Group keys are column references                                                        |
| Sorting and limits | Column sorts with nulls last in both directions. Nonnegative, non-nullable int4 limits are emitted as i64 literals. Use a unique tie breaker for repeatable top-N results             |
| Rejected           | Writes, unregistered statements, joins, sets, inline values, named grouping sets, custom codecs, arithmetic and other unsupported expressions                                         |

Planning failures include a reason and a path. Invalid arguments produce an execution input error. The exporter never falls back to SQL. It limits names to 256 UTF-16 code units, schemas to 1–512 columns, sort and grouping keys to 512, planner paths to 32 components, protobuf nesting to 90 and binary plans to 1 MiB. The SQL planner retains its own depth behavior.

**Arrow Acero.** PyArrow 26.0.1 executed the same filter and global-count bytes with matching values, names and integer widths. It widened required fields to nullable and failed on the grouped top-N fixture. Only the two partial comparisons run in CI. Acero is not a supported export profile.

**Grouping sets.** For the sets `[], [score], [id], [score,id]`, DataFusion 56 returned an unsigned byte mask with value 3 for the total. The [Substrait aggregate contract](https://substrait.io/relations/logical_relations/) calls for a zero-based i32 set index, which would be 0. The SQL backends support `Q.groupingSets`. The exporter rejects this operation until the dimension labels can be preserved.

## Implementation and review decisions

- [ReadPlanner](../../packages/query/src/read-planner.ts) shares iterative traversal, lexical provider resolution, key evidence, parameter identities and relational facts. Backends build their own representations. Existing compute plans retain SQL and connection ownership. The Substrait subpath returns an artifact that can cross processes.
- The [field resolver](../../packages/query/src/planner-facts.ts) checks binder scope. The exporter maps names to [input ordinals](https://substrait.io/relations/basics/) even when the provider and logical relation have equal widths. A [project](https://substrait.io/relations/logical_relations/#project-operation) appends expressions. The literal fixture emits positions 3 and 4 after three incoming fields.
- The probe compares the deserialized literal plan with an independent control before execution and checks rejection of a mutated signature. DataFusion [strips the function suffix](https://github.com/apache/datafusion/blob/56.0.0/datafusion/substrait/src/logical_plan/consumer/expr/scalar_function.rs#L84-L93), so it accepted both `gt:any_any` and `gt:i32_i32`. The [tagged comparison definition](https://github.com/substrait-io/substrait/blob/v0.85.0/extensions/functions_comparison.yaml) and [compound name rules](https://github.com/substrait-io/substrait/blob/v0.85.0/site/docs/extensions/index.md#L130) call for `gt:any_any`.
- Arithmetic stays disabled in this profile. When the DuckDB division setting changed, a sum over integer divisions `4 / 0` and `6 / 2` switched from an error to 3. Require explicit [function behavior](https://substrait.io/expressions/scalar_functions/) and cross-engine tests for rounding, overflow and errors before adding arithmetic.

## Regenerating the wire schema

[generate.py](generate.py) selects fields from the tagged [Substrait protobuf definitions](https://github.com/substrait-io/substrait/tree/v0.85.0/proto/substrait) under [Apache-2.0](https://github.com/substrait-io/substrait/blob/v0.85.0/LICENSE). The [write-only encoder](../../packages/query/src/substrait/binary.ts) uses those field numbers, types and repetition flags directly. To regenerate from the repository root, run

```sh
work=$(mktemp -d)
curl -fsSL https://codeload.github.com/substrait-io/substrait/tar.gz/refs/tags/v0.85.0 -o "$work/source.tar.gz"
echo "8dedb0cb755e9704773264987b5134a7502798d7ac105881f9b09840ce19a541  $work/source.tar.gz" | shasum -a 256 -c -
tar -xzf "$work/source.tar.gz" -C "$work"
uv run --no-project --python 3.13 --with grpcio-tools==1.76.0 python -m grpc_tools.protoc -I "$work/substrait-0.85.0/proto" --include_imports --descriptor_set_out="$work/substrait.pb" substrait/plan.proto
uv run --no-project --python 3.13 --with grpcio-tools==1.76.0 python docs/substrait/generate.py "$work/substrait.pb" > packages/query/src/substrait/schema.ts
pnpm exec oxfmt --write packages/query/src/substrait/schema.ts
```

## Taxi overview experiment

The [taxi overview](../../apps/taxi-workbench/server/src/taxi/overview.ts) keeps its two concurrent reports. In a local DuckDB 2.0.1 experiment on 250,000 synthetic trips, both approaches returned the same summary and 298 groups, and agreed on a filter matching zero trips. After warm-up, 12 alternating runs gave median elapsed times of 8.7 ms for the concurrent pair and 15.4 ms for a combined grouping-sets query. The combined version also computed average distance and duration for every group. This local result does not predict Databricks warehouse latency.
