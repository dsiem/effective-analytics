import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Compute,
  Provider,
  type Read,
  Q,
  Scalar,
  duckdbCapabilities,
} from "@effective-analytics/query";
import { makeClient } from "@effective-analytics/query/duckdb";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiClient,
  HttpApiGroup,
} from "effect/http-api";
import { report } from "@effective-analytics/query/http";
import { handler } from "@effective-analytics/query/http/server";
import { centimetres, distances } from "./report-contracts.js";

const lengths = Q.relation("Lengths", { id: Scalar.int8, cm: centimetres });
const byLength = Q.from(lengths).pipe(
  Q.where((row) => Q.gte(row.cm, Q.param("min", centimetres))),
);
const search = report("search", byLength);
const allLengths = Q.from(lengths);
const list = report("list", allLengths);
const mine = report("mine", byLength);
const api = HttpApi.make("measurements").add(
  HttpApiGroup.make("reports").add(
    search.endpoint,
    list.endpoint,
    mine.endpoint,
  ),
);

const data = Q.values({ ...lengths.fields, tenant: Scalar.text }, [
  { id: 9007199254740993n, cm: 100, tenant: "north" },
  { id: 1n, cm: 50, tenant: "south" },
]);
const visible = Provider.bind(
  lengths,
  data.pipe(Q.select(({ id, cm }) => ({ id, cm }))),
);
const privateSource = Provider.bind(
  lengths,
  data.pipe(
    Q.where((row) => Q.eq(row.tenant, Q.param("tenant", Scalar.text))),
    Q.select(({ id, cm }) => ({ id, cm })),
  ),
);

test("DuckDB prepared reads serve domain rows over the generated client without exposing provider inputs", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compute = Compute.make(yield* makeClient(), {
          database: "memory",
          target: {
            dialect: "duckdb",
            id: "reports",
            access: "read-only",
            capabilities: duckdbCapabilities,
            domains: [],
          },
        });
        const reads = yield* compute.prepare({
          search: Q.provide(byLength, visible),
          list: Q.provide(allLengths, visible),
          mine: Q.provide(byLength, privateSource),
          totals: Q.values(
            { cm: Scalar.nullable(centimetres), count: Scalar.int8 },
            [
              { cm: 100, count: 2n },
              { cm: 200, count: 1n },
            ],
          ),
        });
        const opposite = Q.from(lengths).pipe(
          Q.where((row) => Q.lt(row.cm, Q.param("min", centimetres))),
        );
        const { below } = yield* compute.prepare({
          below: Q.provide(opposite, visible),
        });
        assert.throws(() => handler(search, below), /same declaration/);
        assert.throws(
          // @ts-expect-error a private provider marker cannot be supplied by the endpoint
          () => handler(mine, reads.mine),
          /private parameters/,
        );
        assert.throws(
          () => handler(search, { ...reads.search, all: below.all }),
          /same declaration/,
        );
        // Widening a read to a structural interface can erase the actual parameters.
        const ranked = report("ranked", distances);
        const widened: Read.Read<
          typeof ranked.contract.input.Type,
          typeof ranked.contract.row.Type,
          unknown
        > = reads.totals;
        assert.throws(
          // @ts-expect-error a plan cannot confer the identity of a prepared read
          () => handler(ranked, { ...widened, plan: reads.totals.plan }),
          /same declaration/,
        );
        const rebound = { all: widened.all.bind(widened) };
        assert.throws(
          // @ts-expect-error a bare Read has lost the declaration required for direct binding
          () => handler(ranked, rebound),
          /same declaration/,
        );
        const handlers = HttpApiBuilder.group(api, "reports", (group) =>
          group.handleAll({
            search: handler(search, reads.search),
            list: handler(list, reads.list),
            mine: handler(mine, (input) =>
              reads.mine.all({ ...input, tenant: "north" }),
            ),
          }),
        );
        const app = HttpRouter.toWebHandler(
          HttpApiBuilder.layer(api).pipe(
            Layer.provide(handlers),
            Layer.provideMerge(HttpServer.layerServices),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(app.dispose));
        const fetch: typeof globalThis.fetch = (input, init) =>
          app.handler(new Request(input, init));
        const { reports } = yield* HttpApiClient.make(api, {
          baseUrl: "http://localhost",
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );
        const large = { id: 9007199254740993n, cm: 100 };
        assert.deepEqual(yield* reports.search({ payload: { min: 75 } }), [
          large,
        ]);
        assert.deepEqual(yield* reports.mine({ payload: { min: 10 } }), [
          large,
        ]);
        assert.equal((yield* reports.list({ payload: {} })).length, 2);
        for (const name of ["search", "list", "mine"]) {
          const response = yield* Effect.promise(() =>
            fetch("http://localhost/" + name, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(
                name === "list"
                  ? { tenant: "south" }
                  : { min: 10, tenant: "south" },
              ),
            }),
          );
          assert.equal(response.status, 400);
        }
      }),
    ),
  );
});

test("input discovery stops at providers and rejects separately declared parameters", () => {
  assert.throws(
    () => report("private", Q.provide(byLength, privateSource)),
    /before applying/,
  );
  const twice = byLength.pipe(
    Q.where((row) => Q.lt(row.cm, Q.param("min", centimetres))),
  );
  assert.throws(() => report("ambiguous", twice), /separately declared/);
  assert.throws(
    () =>
      report("empty", {
        input: Schema.Struct({}),
        row: Schema.Struct({ id: Schema.String }),
      }),
    /empty payload/,
  );
});

test("prepared failures separate invalid inputs from private execution details", async () => {
  for (const reason of ["Input", "Decode", "WrongTarget"] as const) {
    const read = handler(search, (_input) =>
      Effect.fail(
        new Compute.ExecutionError({ reason, message: "private details" }),
      ),
    );
    const error = await Effect.runPromise(
      Effect.flip(read({ payload: { min: 1 } })),
    );
    assert.equal(error._tag, "QueryFailed");
    assert.doesNotMatch(JSON.stringify(error), /private details/);
  }
});

test("only client-supplied arguments produce 400, and incompatible domain rows fail as 502", async () => {
  const tenant = report("tenant", Q.from(lengths));
  const integer = report(
    "integer",
    Q.values({ value: Scalar.int4 }, [{ value: 1 }]),
  );
  const limited = Q.take(Q.from(lengths), Q.param("limit", Scalar.int4));
  const page = report("page", limited);
  const digits = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
    Schema.decodeTo(Schema.FiniteFromString),
  );
  const encoded = report(
    "encoded",
    {
      input: Schema.Struct({ value: Schema.Finite }),
      row: Schema.Struct({ value: digits }),
    },
    { rowEncoding: "schema" },
  );
  const copied = report("copied", limited);
  const internal = report("internal", limited);
  const api = HttpApi.make("boundary").add(
    HttpApiGroup.make("reports").add(
      tenant.endpoint,
      integer.endpoint,
      page.endpoint,
      encoded.endpoint,
      copied.endpoint,
      internal.endpoint,
    ),
  );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compute = Compute.make(yield* makeClient(), {
          database: "memory",
          target: {
            dialect: "duckdb",
            id: "reports",
            access: "read-only",
            capabilities: duckdbCapabilities,
            domains: [],
          },
        });
        const reads = yield* compute.prepare({
          private: Q.provide(Q.from(lengths), privateSource),
          fractional: Q.values({ value: Scalar.double }, [{ value: 1.5 }]),
          page: Q.provide(limited, visible),
        });
        const routes = HttpApiBuilder.group(api, "reports", (group) =>
          group.handleAll({
            tenant: handler(tenant, () =>
              reads.private.all({ tenant: "private\0tenant" }),
            ),
            integer: handler(integer, () => reads.fractional.all()),
            page: handler(page, reads.page),
            encoded: handler(encoded, (input) => Effect.succeed([input]), {
              classifyError: () => 403,
            }),
            copied: handler(copied, (input) => reads.page.all({ ...input })),
            internal: handler(internal, ({ limit }) =>
              reads.page.all({ limit: limit - 10 }),
            ),
          }),
        );
        const app = HttpRouter.toWebHandler(
          HttpApiBuilder.layer(api).pipe(
            Layer.provide(routes),
            Layer.provideMerge(HttpServer.layerServices),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(app.dispose));
        for (const [path, payload, status] of [
          ["tenant", {}, 502],
          ["integer", {}, 502],
          ["page", { limit: -1 }, 400],
          ["encoded", { value: 12 }, 200],
          // Valid domain number, rejected only when encoding the wire string.
          ["encoded", { value: 12.5 }, 502],
          ["copied", { limit: -1 }, 502],
          ["internal", { limit: 1 }, 502],
        ] as const) {
          const response = yield* Effect.promise(() =>
            app.handler(
              new Request("http://localhost/" + path, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload),
              }),
            ),
          );
          assert.equal(response.status, status, path);
          if (status === 200)
            assert.deepEqual(yield* Effect.promise(() => response.json()), [
              { value: "12" },
            ]);
          if (status === 502)
            assert.deepEqual(yield* Effect.promise(() => response.json()), {
              _tag: "QueryFailed",
            });
        }
      }),
    ),
  );
});
