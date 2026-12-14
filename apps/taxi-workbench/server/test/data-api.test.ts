import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import { endpoint, wire } from "./lakebase-fixture.js";
import { Collaboration as TaxiCollaboration } from "../src/collaboration.js";
import * as DataApi from "@effective-analytics/databricks-lakebase/data-api";
import * as Collaboration from "@effective-analytics/databricks-lakebase/collaboration";
import { installCollaboration } from "@effective-analytics/databricks-lakebase/collaboration-setup";
import * as Reactivity from "effect/reactivity/Reactivity";
import {
  SavedFilter,
  SavedFiltersPage,
} from "@effective-analytics/taxi-contracts/saved-filters";
import {
  TripComment,
  TripComments as CommentPage,
} from "@effective-analytics/taxi-contracts/trip-comments";
import { Routes } from "../src/routes.js";
import { Settings } from "../src/settings.js";
import { AnalysisRuns } from "../src/analysis-runs.js";
import { Analytics } from "../src/taxi/analytics.js";
import { Genie } from "../src/genie/service.js";
import { Workspace } from "../src/workspace.js";
import { initializeAppSchema } from "../../scripts/lakebase-schema.js";
import { embeddedPostgres } from "./embedded-postgres.js";
import { trip, tripSummary, savedFilter } from "./http-fixture.js";

function taxiApp(
  fetch: typeof globalThis.fetch,
  url = endpoint,
  env: Record<string, string> = { DATABRICKS_APP_NAME: "taxi" },
  development = false,
) {
  return HttpRouter.toWebHandler(
    Routes.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(AnalysisRuns, {}),
          Layer.mock(Analytics, {}),
          Layer.mock(Genie, {}),
          Layer.mock(Workspace, {
            host: "https://workspace.invalid",
            principal: "app",
            accessToken: Effect.succeed(Redacted.make("app")),
            request: () => Effect.die("unexpected app request"),
          }),
        ).pipe(
          Layer.provideMerge(TaxiCollaboration.layer(development)),
          Layer.provideMerge(
            Settings.layer.pipe(
              Layer.provide(
                Layer.succeed(
                  ConfigProvider.ConfigProvider,
                  ConfigProvider.fromEnvRecord({
                    ...env,
                    TAXI_DATA_API_URL: url,
                    LAKEBASE_ENDPOINT: "must-not-fall-back",
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
      Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      Layer.provideMerge(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
}
test("a hosted app never falls back to the app principal", async (t) => {
  const app = taxiApp(async () => {
    throw new Error("unexpected fetch");
  }, "");
  t.after(app.dispose);
  const response = await app.handler(
    new Request("https://taxi.test/api/saved-filters"),
  );
  assert.equal(response.status, 503);
});

test("hosted Taxi uses the forwarded token for all seven operations and enforces private ownership", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* initializeAppSchema(sql);
      yield* sql`CREATE ROLE alice`;
      yield* sql`CREATE ROLE bob`;
      yield* sql`GRANT ea_collaborator TO alice,bob`;
      yield* sql`INSERT INTO ea_collaboration.viewers VALUES ('alice','proxy:42','Avery'), ('bob','proxy:55','Bob')`;
      yield* sql`INSERT INTO ea_collaboration.saved_filters(id,title,visibility,owner_id)
        VALUES (${savedFilter.id},'My commute','private','proxy:42')`;
      yield* sql`INSERT INTO ea_collaboration.record_comments(id,record_id,snapshot,body,author_id,author,created_at)
      SELECT gen_random_uuid(),'thread',${JSON.stringify({ ...tripSummary, trip_id: "thread" })}::jsonb,
        'Note '||i,'proxy:42',jsonb_build_object('name','Avery','email','alice'),'2025-01-01 01:02:03.456789+00' FROM generate_series(1,27) i`;
      yield* sql`INSERT INTO ea_collaboration.saved_filters(id,title,visibility,owner_id,updated_at)
      SELECT gen_random_uuid(),'Bulk '||i,'private','proxy:55','2025-01-01 01:02:03.456789+00'
      FROM generate_series(1,26) i`;
      const calls = new Set<string>();
      const fetch = wire(sql, calls);
      const app = taxiApp(fetch);
      const request = async (
        viewer: string,
        path: string,
        method = "GET",
        payload?: unknown,
        expected = 200,
      ) => {
        const r = await app.handler(
          new Request("https://taxi.test/api/" + path, {
            method,
            headers: {
              "content-type": "application/json",
              "x-forwarded-user": "spoof",
              "x-forwarded-email": "spoof@example.com",
              ...(viewer ? { "x-forwarded-access-token": viewer } : {}),
            },
            ...(payload ? { body: JSON.stringify(payload) } : {}),
          }),
        );
        const value = await r.json();
        assert.equal(r.status, expected, JSON.stringify({ path, value }));
        return value;
      };
      yield* Effect.promise(async () => {
        const a = "token-a",
          b = "token-b",
          filters = "saved-filters";
        try {
          await request("", filters, "GET", undefined, 403);
          await request("denied", filters, "GET", undefined, 403);
          const page = (token: string, path = filters) =>
            request(token, path).then(
              Schema.decodeUnknownSync(SavedFiltersPage),
            );
          const [mine, others] = await Promise.all([page(a), page(b)]);
          assert.equal(mine.rows[0]?.title, "My commute");
          assert.equal(mine.rows[0]?.is_owner, true);
          assert.ok(others.nextCursor);
          assert.equal(others.rows.length, 24);
          assert.equal(
            others.nextCursor.updatedAt,
            "2025-01-01T01:02:03.456789Z",
          );
          const rest = await page(
            b,
            filters +
              "?cursor=" +
              encodeURIComponent(JSON.stringify(others.nextCursor)),
          );
          assert.equal(rest.nextCursor, null);
          assert.equal(
            new Set([...others.rows, ...rest.rows].map((r) => r.id)).size,
            26,
          );
          const byId =
            filters +
            "?ids=" +
            encodeURIComponent(JSON.stringify([savedFilter.id]));
          assert.deepEqual((await page(a, byId)).rows, mine.rows);
          assert.deepEqual((await page(b, byId)).rows, []);
          const create = {
            ...savedFilter,
            id: crypto.randomUUID(),
            title: "Hotel % ride",
            visibility: "private",
          };
          const row = Schema.decodeUnknownSync(SavedFilter)(
            await request(a, filters, "PUT", create),
          );
          assert.deepEqual(row.author, { name: "Avery", email: "alice" });
          assert.equal(row.version, 1);
          assert.deepEqual(await request(a, filters, "PUT", create), row);
          await request(
            a,
            filters,
            "PUT",
            { ...create, title: "changed" },
            409,
          );
          const pinPath = filters + "/" + create.id + "/pin";
          const pin = { pinned: true, version: 1 };
          await request(b, pinPath, "PATCH", pin, 404);
          const shared = Schema.decodeUnknownSync(SavedFilter)(
            await request(a, filters, "PUT", {
              ...create,
              version: 1,
              visibility: "shared",
            }),
          );
          assert.equal(shared.version, 2);
          const found = await page(b, filters + "?q=avery%20%25%2010001");
          assert.equal(found.rows[0]?.is_owner, false);
          await request(b, pinPath, "PATCH", { ...pin, version: 2 }, 403);
          const pinned = Schema.decodeUnknownSync(SavedFilter)(
            await request(a, pinPath, "PATCH", { ...pin, version: 2 }),
          );
          assert.equal(pinned.version, 3);
          assert.equal(pinned.pinned, true);
          assert.deepEqual(
            await request(a, pinPath, "PATCH", { ...pin, version: 2 }),
            pinned,
          );
          const remove = filters + "/" + create.id + "?version=";
          await request(a, remove + "2", "DELETE", undefined, 409);
          await request(b, remove + "3", "DELETE", undefined, 403);
          await request(a, remove + "3", "DELETE");
          await request(a, remove + "3", "DELETE");
          await request(a, filters, "PUT", create, 404);
          assert.deepEqual((await page(b, filters + "?q=hotel")).rows, []);
          const note = {
            id: crypto.randomUUID(),
            body: "Check fare",
            trip: tripSummary,
          };
          const post = "trip-comments";
          const saved = Schema.decodeUnknownSync(TripComment)(
            await request(a, post, "POST", {
              ...note,
              author: { name: "spoof" },
            }),
          );
          assert.equal(saved.author?.name, "Avery");
          assert.deepEqual(await request(a, post, "POST", note), saved);
          await request(b, post, "POST", note, 400);
          await request(a, post, "POST", { ...note, body: "different" }, 400);
          const thread = Schema.decodeUnknownSync(CommentPage)(
            await request(b, post + "?tripId=trip-1"),
          );
          assert.deepEqual(
            thread.rows.map((r: { body: string }) => r.body),
            ["Check fare"],
          );
          assert.deepEqual(
            await request(
              b,
              "trip-comment-counts?tripIds=" +
                encodeURIComponent(JSON.stringify(["trip-1", "empty"])),
            ),
            { "trip-1": 1, empty: 0 },
          );
          const path = post + "?tripId=thread";
          const first = Schema.decodeUnknownSync(CommentPage)(
            await request(a, path),
          );
          assert.equal(first.rows.length, 25);
          assert.equal(
            first.nextCursor?.createdAt,
            "2025-01-01T01:02:03.456789Z",
          );
          const last = Schema.decodeUnknownSync(CommentPage)(
            await request(
              b,
              path +
                "&cursor=" +
                encodeURIComponent(JSON.stringify(first.nextCursor)),
            ),
          );
          assert.equal(last.nextCursor, null);
          assert.equal(
            new Set([...first.rows, ...last.rows].map((r) => r.id)).size,
            27,
          );
          assert.equal(calls.size, 5);
        } finally {
          await app.dispose();
        }
      });
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("direct database calls cannot forge authors, corrupt shared pages, or bypass revocation", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* initializeAppSchema(sql);
      yield* sql`CREATE ROLE reader`;
      yield* sql`GRANT ea_collaborator TO reader`;
      yield* sql`INSERT INTO ea_collaboration.viewers VALUES ('reader','person-1','Reader')`;
      const asReader = <A, E>(query: Effect.Effect<A, E>) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SET LOCAL ROLE reader`;
            return yield* query;
          }),
        );
      const write = (record: unknown, body = "Review") =>
        sql`SELECT public.ea_add_comment(${JSON.stringify({
          record,
          recordId: trip.trip_id,
          id: crypto.randomUUID(),
          body,
        })}::jsonb)`;
      const save = (filters: unknown) =>
        sql`SELECT public.ea_write_filter(${JSON.stringify({
          ...savedFilter,
          filters,
          _tag: "save",
          id: crypto.randomUUID(),
        })}::jsonb)`;
      yield* asReader(write(trip));
      yield* asReader(save({ from: "2016-02-29", to: "2016-03-01" }));
      for (const invalid of [
        write({ ...trip, trip_id: "mismatch" }),
        write({ ...trip, fare: null }),
        write({ ...trip, details: { ...trip.details, passenger_count: 0.1 } }),
        write({
          ...trip,
          details: {
            ...trip.details,
            pickup_location: { longitude: 12, latitude: 91 },
          },
        }),
        write(trip, "\uFEFF"),
        write(trip, "😀".repeat(2001)),
        sql`UPDATE ea_collaboration.saved_filters SET title=' ',last_write='edit'`,
        sql`UPDATE ea_collaboration.saved_filters SET body=repeat('😀',5001),last_write='edit'`,
        save({ zip: 10001 }),
        save({ from: "2016-02-31" }),
        save({ from: "2016-02-02", to: "2016-02-01" }),
        sql`UPDATE ea_collaboration.saved_filters SET owner_id='person-2'`,
        sql`UPDATE ea_collaboration.saved_filters SET filters='{"zip":"?"}',last_write='edit'`,
        sql`UPDATE ea_collaboration.record_comments SET author='null'`,
        sql`DELETE FROM ea_collaboration.saved_filters`,
        sql`UPDATE ea_collaboration.viewers SET display_name='someone else'`,
      ])
        yield* Effect.flip(asReader(invalid));
      assert.deepEqual(
        yield* sql`SELECT author_id,author->>'name' AS name FROM ea_collaboration.record_comments`,
        [{ author_id: "person-1", name: "Reader" }],
      );
      yield* sql`DELETE FROM ea_collaboration.viewers`;
      yield* Effect.flip(asReader(sql`SELECT public.ea_list_filters('{}')`));
      yield* Effect.flip(asReader(write(trip)));
      yield* Effect.flip(asReader(save({})));
      assert.deepEqual(
        yield* asReader(sql`SELECT * FROM ea_collaboration.record_comments`),
        [],
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("policy failures roll back setup and a second app cannot replace the installed policies", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      const failed = yield* Effect.flip(
        installCollaboration(sql, {
          application: "orders",
          policies: () => Effect.fail("policy rejected"),
        }),
      );
      assert.equal(failed, "policy rejected");
      yield* initializeAppSchema(sql);
      yield* initializeAppSchema(sql);
      const conflict = yield* Effect.flip(
        installCollaboration(sql, {
          application: "orders",
          policies: () => Effect.die("unexpected policy installation"),
        }),
      );
      assert.equal(conflict._tag, "CollaborationDatabaseConflict");
      assert.deepEqual(
        yield* sql`SELECT policyname FROM pg_policies
          WHERE schemaname = 'ea_collaboration' AND policyname LIKE 'taxi_%'
          ORDER BY policyname`,
        [{ policyname: "taxi_filters" }, { policyname: "taxi_snapshot" }],
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("an order app can use both capabilities with its own codecs", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* installCollaboration(sql, { application: "orders" });
      yield* sql`CREATE ROLE alice`;
      yield* sql`GRANT ea_collaborator TO alice`;
      yield* sql`INSERT INTO ea_collaboration.viewers VALUES ('alice','account-1','Alice')`;
      const database = DataApi.layer(endpoint);
      const notes = yield* Collaboration.recordComments(
        Schema.Struct({
          reference: Schema.String,
          remaining: Schema.Int,
        }),
        (r) => r.reference,
      ).pipe(Effect.provide(database));
      const filters = yield* Collaboration.savedFilters(
        Schema.Struct({
          region: Schema.String,
          minimum: Schema.NumberFromString.check(Schema.isInt()),
        }).pipe(Schema.encodeKeys({ minimum: "min_units" })),
      ).pipe(Effect.provide(database));
      yield* Effect.gen(function* () {
        const record = { reference: "A-17", remaining: 6 };
        const draft = { record, id: crypto.randomUUID(), body: "Expedite" };
        const comment = yield* notes.add(draft);
        assert.deepEqual((yield* notes.list({ recordId: "A-17" })).rows, [
          comment,
        ]);
        assert.deepEqual(
          yield* notes.add({ ...draft, record: { ...record, remaining: 5 } }),
          comment,
        );
        const saved = yield* filters.save({
          id: crypto.randomUUID(),
          title: "Follow up",
          body: "",
          filters: { region: "EMEA", minimum: 42 },
          version: null,
          visibility: "private",
        });
        assert.deepEqual((yield* filters.list({ q: "emea 42" })).rows, [saved]);
        assert.deepEqual(
          yield* sql`SELECT filters FROM ea_collaboration.saved_filters`,
          [{ filters: { region: "EMEA", min_units: "42" } }],
        );
        assert.deepEqual(yield* notes.counts(["A-17", "B-18"]), {
          "A-17": 1,
          "B-18": 0,
        });
        yield* filters.remove(saved);
        yield* filters.remove(saved);
        assert.deepEqual(
          yield* sql`SELECT filters FROM ea_collaboration.saved_filters`,
          [{ filters: {} }],
        );
      }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, wire(sql)),
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(
            new Request("https://orders.test", {
              headers: {
                "x-forwarded-user": "viewer",
                "x-forwarded-access-token": "token-a",
              },
            }),
          ),
        ),
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("only direct loopback development uses CLI OAuth, ignoring browser and app credentials", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "taxi-cli-"));
  const path = process.env.PATH;
  t.after(async () => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    await rm(directory, { force: true, recursive: true });
  });
  const cli = join(directory, "databricks");
  await writeFile(
    cli,
    `#!/bin/sh
echo "$*" >> "$0.calls"
[ "$(wc -l < "$0.calls")" -gt 1 ] || exit 1
echo '{"access_token":"token-a"}'
`,
    { mode: 0o700 },
  );
  process.env.PATH = [directory, path].join(delimiter);
  const credentials = {
    DATABRICKS_CONFIG_PROFILE: "taxi-viewer",
    DATABRICKS_TOKEN: "app-token",
  };
  const url = "http://localhost/api/saved-filters";
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* initializeAppSchema(sql);
      yield* sql`CREATE ROLE alice`;
      yield* sql`CREATE ROLE bob`;
      yield* sql`GRANT ea_collaborator TO alice,bob`;
      yield* sql`INSERT INTO ea_collaboration.viewers VALUES ('alice','person-1','Alice'),('bob','person-2','Bob')`;
      const fetch = wire(sql);
      const local = taxiApp(fetch, endpoint, credentials, true);
      const proxy = taxiApp(fetch, endpoint, credentials);
      const headers = {
        "x-forwarded-user": "untrusted",
        "x-forwarded-access-token": "token-b",
        "content-type": "application/json",
      };
      yield* Effect.promise(async () => {
        try {
          const read = () => local.handler(new Request(url, { headers }));
          // Missing CLI credentials must not cause a switch to an incoming bearer.
          assert.equal((await read()).status, 503);
          const create = await local.handler(
            new Request(url, {
              method: "PUT",
              headers,
              body: JSON.stringify({ ...savedFilter, visibility: "private" }),
            }),
          );
          assert.equal(create.status, 200);
          const saved = Schema.decodeUnknownSync(SavedFilter)(
            await create.json(),
          );
          assert.equal(saved.author?.name, "Alice");
          assert.deepEqual(
            Schema.decodeUnknownSync(SavedFiltersPage)(
              await (await read()).json(),
            ).rows,
            [saved],
          );
          const comment = await local.handler(
            new Request("http://localhost/api/trip-comments", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                id: crypto.randomUUID(),
                body: "Review",
                trip: tripSummary,
              }),
            }),
          );
          assert.equal(
            Schema.decodeUnknownSync(TripComment)(await comment.json()).author
              ?.name,
            "Alice",
          );
          assert.equal((await proxy.handler(new Request(url))).status, 403);
          const asBob = await proxy.handler(new Request(url, { headers }));
          assert.deepEqual(
            Schema.decodeUnknownSync(SavedFiltersPage)(await asBob.json()).rows,
            [],
          );
          const asAlice = await proxy.handler(
            new Request(url, {
              headers: { ...headers, "x-forwarded-access-token": "token-a" },
            }),
          );
          assert.deepEqual(
            Schema.decodeUnknownSync(SavedFiltersPage)(await asAlice.json())
              .rows,
            [saved],
          );
          for (const settings of [
            { DATABRICKS_APP_NAME: "taxi" },
            { DATABRICKS_CLIENT_ID: "app" },
            { APP_BIND_HOST: "0.0.0.0" },
          ]) {
            const guarded = taxiApp(
              fetch,
              endpoint,
              { ...credentials, ...settings },
              true,
            );
            try {
              assert.equal(
                (await guarded.handler(new Request(url))).status,
                403,
              );
            } finally {
              await guarded.dispose();
            }
          }
          assert.equal(
            await readFile(cli + ".calls", "utf8"),
            "auth token --profile taxi-viewer\nauth token --profile taxi-viewer\n",
          );
        } finally {
          await local.dispose();
          await proxy.dispose();
        }
      });
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});
