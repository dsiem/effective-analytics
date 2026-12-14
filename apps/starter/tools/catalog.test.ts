import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { loadMetadata, render, tableName } from "./catalog.js";

const table = tableName("main.sales.orders");
test("offline inspection projects named fields in order without losing precision or nullability", async () => {
  const metadata = await Effect.runPromise(
    loadMetadata(table, "test/orders.json"),
  );
  const { fields, data } = render(table, metadata, "total,region,order_id");
  assert.match(
    fields,
    /"total": Scalar.nullable\(Scalar.sparkDecimal\(38, 18\)\),\s+"region": Scalar.text,\s+"order_id": Scalar.int8,/,
  );
  assert.doesNotMatch(fields, /units|main/);
  assert.match(data, /BigInt/);
  const all = render(table, metadata);
  assert.match(all.fields, /Scalar.sparkDecimal\(12, 2\)/);
  assert.match(
    render(table, metadata, "region", "Regions").fields,
    /export const Regions = Q.relation\("Regions",/,
  );
  for (const name of ["Q", "Scalar", "class", "X;alert(1)", "X-Y"])
    assert.throws(
      () => render(table, metadata, undefined, name),
      /relation name/,
    );
  assert.equal(all.dimension, "region");
  assert.equal(
    render(table, metadata, "order_id,channel,region").dimension,
    "channel",
  );
  assert.equal(render(table, metadata, "units,order_id").dimension, "units");
  assert.match(all.data, /North/);
  assert.match(all.data, /Partner/);
  assert.throws(() => render(table, metadata, "region,region"), /once/);
  assert.throws(() => render(table, metadata, "missing"), /Unknown/);
});

test("rejects ambiguous names, lossy conversions and incompatible collations", () => {
  for (const name of ["a.b", "a..c", "a.b.c.d", "a.b.${x}"])
    assert.throws(() => tableName(name));
  for (const type of [
    { name: "timestamp" },
    { name: "decimal", precision: 10, scale: 11 },
    { name: "string", collation: "UTF8_LCASE" },
  ]) {
    assert.throws(
      () =>
        render(table, { columns: [{ name: "field", nullable: true, type }] }),
      /--columns/,
    );
  }
  const odd = 'a"b`c';
  const output = render(table, {
    columns: [{ name: odd, nullable: false, type: { name: "int" } }],
  });
  assert.ok(output.fields.includes(JSON.stringify(odd)));
});

test("inspection explains the specific unsupported type", () => {
  const inspect = (type: {
    name: string;
    precision?: number;
    scale?: number;
  }) => render(table, { columns: [{ name: "amount", nullable: false, type }] });
  assert.throws(
    () => inspect({ name: "decimal", precision: 8, scale: 9 }),
    /amount.*precision.*scale/,
  );
  assert.throws(() => inspect({ name: "array" }), /amount.*ARRAY.*--columns/);
  assert.throws(() => inspect({ name: "string" }), /"collation":"UTF8_BINARY"/);
});
