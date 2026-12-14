import assert from "node:assert/strict";
import * as Reactivity from "effect/reactivity/Reactivity";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import type { SqlClient } from "effect/sql/SqlClient";
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";
import {
  RecordComments,
  SavedFilters,
} from "@effective-analytics/lakehouse/lakebase/collaboration";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { embeddedPostgres } from "./embedded-postgres.js";
import { initializeAppSchema } from "../../scripts/lakebase-schema.js";

export const endpoint =
  "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres";
// Only the HTTPS hop is simulated. Execute the named arguments under the
// database role selected by the token, including RLS and invoker grants.
export function wire(
  sql: SqlClient,
  calls = new Set<string>(),
  alice = "alice",
): typeof globalThis.fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    const role = new Map([
      ["Bearer token-a", alice],
      ["Bearer token-b", "bob"],
    ]).get(req.headers.get("authorization")!);
    if (!role) return new Response(null, { status: 403 });
    const name = req.url.slice((endpoint + "/public/rpc/").length);
    calls.add(name);
    const args = (await req.json()) as Record<string, unknown>;
    assert.equal(req.method, "POST");
    assert.equal(Object.keys(args).length, 1);
    const [key] = Object.keys(args);
    assert.ok(key);
    const encoded = JSON.stringify(args[key]);
    assert.doesNotMatch(encoded, /spoof|proxy:42/i);
    const statement =
      name === "ea_comment_counts"
        ? sql`SELECT public.ea_comment_counts(${sql(key)} => ARRAY(SELECT jsonb_array_elements_text(${encoded}::jsonb))) AS result`
        : sql`SELECT public.${sql(name)}(${sql(key)} => ${encoded}::jsonb) AS result`;
    const rows = await Effect.runPromise(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT set_config('role',${role},true)`;
          return yield* statement;
        }),
      ),
    );
    return Response.json(rows[0]?.result);
  };
}

export const viewer = (token: string) =>
  HttpServerRequest.fromWeb(
    new Request("https://taxi.test", {
      headers: token
        ? { "x-forwarded-user": "viewer", "x-forwarded-access-token": token }
        : {},
    }),
  );

export const lakebaseFixture = Effect.gen(function* () {
  const sql = yield* embeddedPostgres;
  yield* initializeAppSchema(sql);
  yield* sql`CREATE ROLE "aj@example.org"`;
  yield* sql`CREATE ROLE bob`;
  yield* sql`GRANT ea_collaborator TO "aj@example.org",bob`;
  yield* sql`INSERT INTO ea_collaboration.viewers VALUES ('aj@example.org','123','Alice Jones'),('bob','456','Alice Jones')`;
  const database = yield* DataApi.connect(endpoint);
  return {
    sql,
    savedFilters: SavedFilters.make({ database, filters: Filters }),
    comments: RecordComments.make({
      database,
      record: TripSnapshot,
      recordId: (trip) => trip.trip_id,
    }),
    services: Layer.merge(
      Layer.succeed(
        FetchHttpClient.Fetch,
        wire(sql, new Set(), "aj@example.org"),
      ),
      Layer.succeed(HttpServerRequest.HttpServerRequest, viewer("token-a")),
    ),
  };
});

export const asBob = Effect.provideService(
  HttpServerRequest.HttpServerRequest,
  viewer("token-b"),
);

export const withLakebase = <A, E>(
  run: (
    fixture: Effect.Success<typeof lakebaseFixture>,
  ) => Effect.Effect<A, E, HttpServerRequest.HttpServerRequest>,
) =>
  Effect.runPromise(
    Effect.flatMap(lakebaseFixture, (fixture) =>
      run(fixture).pipe(Effect.provide(fixture.services)),
    ).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
