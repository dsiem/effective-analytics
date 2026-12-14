import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import type { SourceAssumption } from "../src/planner-contracts.js";
import * as Scalar from "../src/scalar.js";
import { describeTable, validateSparkCatalog } from "../src/spark-catalog.js";

const source: SourceAssumption = {
  domain: "reports",
  database: "spark_catalog",
  table: ["sales", "order`summary"],
  path: ["Join", "left", "Table"],
  access: "read",
  fields: {
    id: Scalar.int4,
    total: Scalar.nullable(Scalar.numeric),
    title: Scalar.text,
  },
  keys: [],
};

const table = (columns: readonly object[]) => [
  { json_metadata: JSON.stringify({ columns }) },
];

const rows = table([
  { name: "id", type: { name: "int" }, nullable: false },
  {
    name: "total",
    type: { name: "decimal", precision: 38, scale: 18 },
    nullable: true,
  },
  {
    name: "title",
    type: { name: "string", collation: "UTF8_BINARY" },
    nullable: false,
  },
]);

test("Spark describes each qualified table once and checks every declaration", () => {
  const calls: unknown[] = [];
  const error = Effect.runSync(
    Effect.flip(
      validateSparkCatalog(
        describeTable((sql, args) => {
          calls.push([sql, args]);
          return Effect.succeed(rows);
        }),
        [
          source,
          {
            ...source,
            path: ["Join", "right", "Table"],
            fields: { id: Scalar.int8 },
          },
        ],
      ),
    ),
  );
  assert.match(error.message, /id must be BIGINT/);
  assert.deepEqual(error.path, ["Join", "right", "Table"]);
  assert.deepEqual(calls, [
    [
      "DESCRIBE TABLE EXTENDED IDENTIFIER(:p1) AS JSON",
      ["`spark_catalog`.`sales`.`order``summary`"],
    ],
  ]);
});

test("Spark rejects unverified nullability, decimal scale, collation, and unique keys", () => {
  for (const [metadata, fields, message] of [
    [rows, { total: Scalar.numeric }, /DECIMAL\(38,18\) NOT NULL/],
    [
      table([
        {
          name: "total",
          type: { name: "decimal", precision: 38, scale: 2 },
          nullable: false,
        },
      ]),
      { total: Scalar.numeric },
      /DECIMAL\(38,18\)/,
    ],
    [
      table([
        {
          name: "title",
          type: { name: "string", collation: "UTF8_LCASE" },
          nullable: false,
        },
      ]),
      { title: Scalar.text },
      /UTF8_BINARY/,
    ],
  ] as const) {
    const error = Effect.runSync(
      Effect.flip(
        validateSparkCatalog(
          () => Effect.succeed(metadata),
          [{ ...source, fields }],
        ),
      ),
    );
    assert.match(error.message, message);
  }
  const error = Effect.runSync(
    Effect.flip(
      validateSparkCatalog(
        () => Effect.succeed(rows),
        [{ ...source, keys: [["id"]] }],
      ),
    ),
  );
  assert.match(error.message, /unique key/);
});

test("malformed Spark table metadata fails planning with the source path", () => {
  for (const metadata of [
    [],
    [{}],
    [{ json_metadata: "not JSON" }],
    table([{ name: "id" }]),
  ]) {
    const error = Effect.runSync(
      Effect.flip(
        validateSparkCatalog(() => Effect.succeed(metadata), [source]),
      ),
    );
    assert.equal(error._tag, "CatalogError");
    assert.deepEqual(error.path, source.path);
    assert.match(error.message, /metadata/);
  }
});

test("explicit monetary precision survives nullable declarations and is checked on physical reads", () => {
  const amount = Scalar.nullable(Scalar.sparkDecimal(12, 2));
  const read = { ...source, fields: { amount } };
  const describe = (scale: number) => () =>
    Effect.succeed(
      table([
        {
          name: "amount",
          nullable: true,
          type: { name: "decimal", precision: 12, scale },
        },
      ]),
    );
  Effect.runSync(validateSparkCatalog(describe(2), [read]));
  const mismatch = Effect.runSync(
    Effect.flip(validateSparkCatalog(describe(3), [read])),
  );
  assert.match(mismatch.message, /DECIMAL\(12,2\)/);
  assert.match(
    Effect.runSync(
      Effect.flip(
        validateSparkCatalog(describe(2), [{ ...read, access: "write" }]),
      ),
    ).message,
    /read-only/,
  );
  assert.throws(() => Scalar.sparkDecimal(12, 13), RangeError);
});

test("declared decimal precision survives every digit without rounding or exponent expansion", () => {
  const decode = Schema.decodeSync(Scalar.sparkDecimal(38, 2).schema);
  const exact = "9".repeat(36) + ".99";
  assert.equal(decode(exact), exact);
  assert.throws(() => decode("1" + exact));
  assert.throws(() => decode("1e999999999"));
  assert.throws(() => decode("0.001"));
  assert.equal(decode("0"), "0.00");
  assert.equal(
    Schema.decodeSync(Scalar.sparkDecimal(2, 2).schema)("-0.5"),
    "-0.50",
  );
  assert.equal(
    Schema.decodeSync(Scalar.sparkDecimal(5, 0).schema)("120e1"),
    "1200",
  );
});
