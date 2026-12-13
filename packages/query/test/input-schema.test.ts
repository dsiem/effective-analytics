import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { Q, Scalar } from "../src/index.js";

test("logical input schemas follow shared parameters across projections, predicates and limits", () => {
  const count = Q.param("count", Scalar.int4);
  const items = Q.values({ id: Scalar.int4 }, [{ id: 1 }]);
  const selected = items.pipe(
    Q.where((row) => Q.lte(row.id, count)),
    Q.select((row) => ({ id: row.id, label: Q.param("label", Scalar.text) })),
  );
  const read = Q.take(Q.union(selected, selected), count);
  const accepts = Schema.is(Q.inputSchema(read));
  assert.equal(accepts({ label: "pick", count: 5 }), true);
  assert.equal(accepts({ count: 5 }), false);
  assert.equal(accepts({ label: "pick", count: 2 ** 31 }), false);
});

test("parameterless reads have a strict empty input and ignore values resembling expressions", () => {
  const literal = Scalar.make(
    "text",
    Schema.fromJsonString(
      Schema.Struct({ _tag: Schema.String, name: Schema.String }),
    ),
  );
  const read = Q.values({ value: literal }, [
    { value: { _tag: "Param", name: "fake" } },
  ]);
  const accepts = Schema.is(Q.inputSchema(read));
  assert.equal(accepts({}), true);
  for (const payload of [{ fake: "x" }, true, 1, [], null])
    assert.equal(accepts(payload), false);
});

test("a count grouped by a null check retains its nullable parameter", () => {
  const key = Q.param("key", Scalar.nullable(Scalar.text));
  const read = Q.groupCount(
    Q.values({}, [{}]),
    () => ({ missing: Q.isNull(key) }),
    "n",
  );
  const accepts = Schema.is(Q.inputSchema(read));
  assert.equal(accepts({ key: null }), true);
  assert.equal(accepts({ key: "value" }), true);
  assert.equal(accepts({}), false);
  assert.equal(accepts({ key: 0 }), false);
});
