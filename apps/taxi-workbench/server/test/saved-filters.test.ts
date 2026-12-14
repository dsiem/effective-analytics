import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import {
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  Layer,
  Redacted,
  Stream,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import {
  AuthorizationError,
  SqlError,
  UnknownError,
} from "effect/sql/SqlError";
import type {
  SavedFilter,
  SavedFilterSearch,
} from "@effective-analytics/taxi-contracts/saved-filters";
import {
  type ServiceError,
  type WorkspaceRequestError,
  UpstreamError,
} from "../src/errors.js";
import { lakebaseLayer, Lakebase } from "../src/lakebase.js";
import { initializeAppSchema } from "../src/lakebase-schema.js";
import { SavedFilters } from "../src/saved-filters.js";
import { Settings } from "../src/settings.js";
import { Workspace } from "../src/workspace.js";
import { lakebaseFixture } from "./lakebase-fixture.js";

const alice = {
  id: "123",
  author: { name: "Alice Jones", email: "aj@example.org" },
};
// Even matching attribution must not grant access to another identity.
const other = { id: "456", author: alice.author };

const input = {
  id: "1b7f2115-e891-46a7-a3ad-c26405b2f5a2",
  title: "A saved filter",
  body: "",
  filters: {},
  version: null,
  visibility: "shared" as const,
};
const operations: Record<
  string,
  (
    savedFilters: typeof SavedFilters.Service,
  ) => Effect.Effect<unknown, ServiceError>
> = {
  list: (savedFilters) => savedFilters.list({}, alice),
  save: (savedFilters) => savedFilters.save(input, alice),
  pin: (savedFilters) =>
    savedFilters.pin(input.id, { version: 1, pinned: true }, alice),
  remove: (savedFilters) => savedFilters.remove(input.id, 1, alice),
};
const runSavedFilters = <A, E>(
  credentials: Effect.Effect<unknown, WorkspaceRequestError>,
  use: (savedFilters: typeof SavedFilters.Service) => Effect.Effect<A, E>,
) =>
  Effect.runPromiseExit(
    Effect.flatMap(SavedFilters, use).pipe(
      Effect.provide(
        SavedFilters.layer.pipe(
          Layer.provide(lakebaseLayer),
          Layer.provide(
            Layer.succeed(Workspace, {
              host: "https://workspace.invalid",
              principal: "app",
              requestEvents: () =>
                Effect.die("Unexpected workspace event request"),
              accessToken: Effect.succeed(Redacted.make("unused")),
              request: () => credentials,
            }),
          ),
          Layer.provide(Settings.layer),
        ),
      ),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord({
          PGHOST: "unused.invalid",
          PGUSER: "test",
          LAKEBASE_ENDPOINT: "endpoint",
        }),
      ),
      Effect.scoped,
    ),
  );

for (const [name, operation] of Object.entries(operations)) {
  test(`SavedFilters.${name} preserves credential diagnostics as a typed service failure`, async () => {
    const original = new Error("credential diagnostic");
    const upstream = new UpstreamError({
      service: "workspace",
      message: "Authentication failed",
      cause: original,
    });
    const exit = await runSavedFilters(Effect.fail(upstream), operation);
    assert.ok(Exit.isFailure(exit));
    const error = Cause.findErrorOption(exit.cause);
    assert.equal(error._tag, "Some");
    if (error._tag === "Some") {
      assert.equal(error.value._tag, "ServiceUnavailable");
      assert.ok("cause" in error.value);
      assert.equal(error.value.cause, upstream);
    }
    assert.equal(Cause.hasDies(exit.cause), false);
  });

  test(`SavedFilters.${name} preserves unexpected defects`, async () => {
    const defect = new Error("programming error");
    const exit = await runSavedFilters(Effect.die(defect), operation);
    assert.ok(Exit.isFailure(exit));
    assert.ok(
      exit.cause.reasons.some(
        (reason) => Cause.isDieReason(reason) && reason.defect === defect,
      ),
    );
    assert.equal(Cause.hasFails(exit.cause), false);
  });

  test(`SavedFilters.${name} preserves interruption`, async () => {
    const exit = await runSavedFilters(Effect.interrupt, operation);
    assert.ok(Exit.isFailure(exit));
    assert.ok(Cause.hasInterruptsOnly(exit.cause));
  });
}

test("invalid Lakebase credential payload is a typed error with its schema diagnostic", async () => {
  const exit = await runSavedFilters(
    Effect.succeed({ token: 42 }),
    (savedFilters) => savedFilters.list({}, alice),
  );
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.equal(error._tag, "Some");
  if (error._tag === "Some" && error.value._tag === "ServiceUnavailable") {
    assert.ok(error.value.cause && typeof error.value.cause === "object");
    assert.equal(Reflect.get(error.value.cause, "_tag"), "SchemaError");
  } else assert.fail("Expected a typed Lakebase failure");
});

const withRows = <A, E>(
  rows: Effect.Effect<ReadonlyArray<unknown>, SqlError>,
  use: (savedFilters: typeof SavedFilters.Service) => Effect.Effect<A, E>,
) =>
  Effect.runPromiseExit(
    Effect.gen(function* () {
      const connection: Connection = {
        execute: () => rows,
        executeUnprepared: () => rows,
        executeRaw: () => rows,
        executeStream: () => Stream.die("Unused stream"),
        executeValues: () => Effect.succeed([]),
        executeValuesUnprepared: () => Effect.succeed([]),
      };
      const sql = yield* SqlClient.make({
        driver: "pg",
        spanAttributes: [],
        compiler: PgClient.makeCompiler(),
        acquirer: Effect.succeed(connection),
      });
      return yield* Effect.flatMap(SavedFilters, use).pipe(
        Effect.provide(SavedFilters.layer),
        Effect.provideService(Lakebase, {
          use: (run) =>
            run(
              Object.assign(sql, {
                json: (value: unknown) => sql`${JSON.stringify(value)}`,
              }),
            ),
        }),
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );

test("saved filter writes report denied table access", async () => {
  const denied = new SqlError({
    reason: new AuthorizationError({ cause: undefined, operation: "query" }),
  });
  const result = await withRows(Effect.fail(denied), (savedFilters) =>
    savedFilters.pin(input.id, { version: 1, pinned: true }),
  );
  assert.ok(Exit.isFailure(result));
  const error = Cause.findErrorOption(result.cause);
  assert.ok(error._tag === "Some" && error.value._tag === "PermissionDenied");
  assert.match(error.value.message, /permission to change these saved filters/);
});

test("a denied Lakebase credential request stays a permission error", async () => {
  const denied = new UpstreamError({
    service: "workspace",
    upstreamStatus: 403,
    message: "internal diagnostic",
  });
  const exit = await runSavedFilters(Effect.fail(denied), (savedFilters) =>
    savedFilters.list({}),
  );
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(error._tag === "Some" && error.value._tag === "PermissionDenied");
  assert.match(error.value.message, /access saved filters and comments/);
});

test("the saved filter store maps SQL failures without losing the original cause", async () => {
  const sqlError = new SqlError({
    reason: new UnknownError({
      cause: new Error("database diagnostic"),
      message: "Database failed",
      operation: "execute",
    }),
  });
  const exit = await withRows(Effect.fail(sqlError), (savedFilters) =>
    savedFilters.list({}, alice),
  );
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(error._tag === "Some" && error.value._tag === "ServiceUnavailable");
  assert.equal(error.value.cause, sqlError);
});

test("the saved filter store preserves row decoding diagnostics", async () => {
  const exit = await withRows(
    Effect.succeed([{ id: "invalid" }]),
    (savedFilters) => savedFilters.list({}, alice),
  );
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(error._tag === "Some" && error.value._tag === "ServiceUnavailable");
  assert.equal(Reflect.get(error.value.cause as object, "_tag"), "SchemaError");
});

test("removing a missing saved filter keeps its distinct not-found error", async () => {
  const exit = await withRows(Effect.succeed([]), (savedFilters) =>
    savedFilters.remove(input.id, 1, alice),
  );
  assert.ok(Exit.isFailure(exit));
  const error = Cause.findErrorOption(exit.cause);
  assert.ok(
    error._tag === "Some" && error.value._tag === "SavedFilterNotFound",
  );
  assert.equal(error.value.id, input.id);
});

test("saved filters support retries, reject stale writes and stay deleted", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      const created = yield* savedFilters.save(input, alice);
      assert.deepEqual(yield* savedFilters.save(input, alice), created);
      yield* initializeAppSchema(sql);
      assert.deepEqual((yield* savedFilters.list({}, alice)).rows, [created]);
      assert.equal(created.version, 1);
      assert.equal(created.pinned, false);
      const duplicate = yield* Effect.result(
        savedFilters.save({ ...input, title: "Duplicate" }, alice),
      );
      assert.ok(
        duplicate._tag === "Failure" &&
          duplicate.failure._tag === "SavedFilterConflict",
      );

      const edits = yield* Effect.all(
        [
          savedFilters
            .save({ ...created, title: "First editor" }, alice)
            .pipe(Effect.result),
          savedFilters
            .save({ ...created, title: "Second editor" }, alice)
            .pipe(Effect.result),
        ],
        { concurrency: 2 },
      );
      const successes = edits.filter((edit) => edit._tag === "Success");
      assert.equal(successes.length, 1);
      const failure = edits.find((edit) => edit._tag === "Failure");
      assert.ok(
        failure?._tag === "Failure" &&
          failure.failure._tag === "SavedFilterConflict",
      );
      const current = (yield* savedFilters.list({}, alice)).rows[0];
      assert.ok(current);
      assert.equal(current.version, 2);
      assert.equal(current.title, successes[0]?.success.title);
      assert.deepEqual(
        yield* savedFilters.save({ ...created, title: current.title }, alice),
        current,
      );

      const stalePin = yield* Effect.result(
        savedFilters.pin(created.id, { version: 1, pinned: true }, alice),
      );
      assert.ok(
        stalePin._tag === "Failure" &&
          stalePin.failure._tag === "SavedFilterConflict",
      );
      const pinned = yield* savedFilters.pin(
        current.id,
        {
          version: current.version,
          pinned: true,
        },
        alice,
      );
      assert.equal(pinned.title, current.title);
      assert.equal(pinned.body, current.body);
      assert.deepEqual(pinned.filters, current.filters);
      assert.equal(pinned.pinned, true);
      assert.equal(pinned.version, 3);
      assert.deepEqual(
        yield* savedFilters.pin(
          current.id,
          {
            version: current.version,
            pinned: true,
          },
          alice,
        ),
        pinned,
      );

      // Matching content cannot turn a pin into a replayed edit.
      const unchangedEdit = yield* Effect.result(
        savedFilters.save(current, alice),
      );
      assert.ok(
        unchangedEdit._tag === "Failure" &&
          unchangedEdit.failure._tag === "SavedFilterConflict",
      );

      const staleEdit = yield* Effect.result(
        savedFilters.save({ ...current, body: "Stale draft" }, alice),
      );
      assert.ok(
        staleEdit._tag === "Failure" &&
          staleEdit.failure._tag === "SavedFilterConflict",
      );
      const staleDelete = yield* Effect.result(
        savedFilters.remove(current.id, current.version, alice),
      );
      assert.ok(
        staleDelete._tag === "Failure" &&
          staleDelete.failure._tag === "SavedFilterConflict",
      );
      const updated = yield* savedFilters.save(
        {
          ...pinned,
          body: "Latest draft",
        },
        alice,
      );
      assert.equal(updated.pinned, true);
      yield* savedFilters.remove(updated.id, updated.version, alice);
      yield* savedFilters.remove(updated.id, updated.version, alice);
      for (const operation of [
        savedFilters.save(input, alice),
        savedFilters.save({ ...updated, body: "Deleted draft" }, alice),
        savedFilters.pin(
          updated.id,
          { version: updated.version, pinned: false },
          alice,
        ),
        savedFilters.remove(updated.id, current.version, alice),
      ]) {
        const result = yield* Effect.result(operation);
        assert.ok(
          result._tag === "Failure" &&
            result.failure._tag === "SavedFilterNotFound",
        );
      }
      assert.deepEqual(yield* savedFilters.list({}, alice), {
        rows: [],
        nextCursor: null,
      });
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("paging through more than 200 saved filters preserves pins, timestamp precision, and ties", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      assert.deepEqual(yield* savedFilters.list({}, alice), {
        rows: [],
        nextCursor: null,
      });
      const inputs = Array.from({ length: 217 }, (_, index) => ({
        ...input,
        id: randomUUID(),
        title: String(index),
      }));
      yield* Effect.forEach(inputs, (savedFilter) =>
        savedFilters.save(savedFilter, alice),
      );
      yield* sql`UPDATE app.user_saved_filters SET pinned = title::int < 26,
        updated_at = '2026-11-13T10:00:00Z'::timestamptz +
          (title::int % 3) * INTERVAL '1 microsecond'`;
      const expected = [...inputs].sort(
        (a, b) =>
          Number(Number(b.title) < 26) - Number(Number(a.title) < 26) ||
          (Number(b.title) % 3) - (Number(a.title) % 3) ||
          b.id.localeCompare(a.id),
      );
      const collected: SavedFilter[] = [];
      let search: SavedFilterSearch = {};
      let pages = 0;
      while (true) {
        const page = yield* savedFilters.list(search, alice);
        pages++;
        assert.ok(pages <= 10, "continuation must advance");
        assert.ok(page.rows.length > 0 && page.rows.length <= 24);
        collected.push(...page.rows);
        if (!page.nextCursor) break;
        search = { cursor: page.nextCursor };
      }
      assert.equal(pages, 10);
      assert.deepEqual(
        collected.map((savedFilter) => savedFilter.id),
        expected.map((savedFilter) => savedFilter.id),
      );
      assert.equal(
        new Set(collected.map((savedFilter) => savedFilter.id)).size,
        217,
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("continuation survives deletion of the boundary saved filter and ignores newer inserts", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      for (let index = 0; index < 25; index++) {
        yield* savedFilters.save(
          {
            ...input,
            id: randomUUID(),
            title: String(index),
          },
          alice,
        );
      }
      yield* sql`UPDATE app.user_saved_filters SET updated_at = '2026-11-13T10:00:00Z'::timestamptz
        + title::int * INTERVAL '1 second'`;
      const first = yield* savedFilters.list({}, alice);
      assert.ok(first.nextCursor);
      const boundary = first.rows.at(-1);
      assert.ok(boundary);
      yield* savedFilters.remove(boundary.id, boundary.version, alice);
      assert.equal((yield* savedFilters.list({}, alice)).nextCursor, null);
      const arrival = yield* savedFilters.save(
        {
          ...input,
          id: randomUUID(),
          title: "New arrival",
        },
        alice,
      );
      yield* sql`UPDATE app.user_saved_filters SET updated_at = '2026-11-14T00:00:00Z'::timestamptz WHERE id = ${arrival.id}::uuid`;
      const last = yield* savedFilters.list(
        { cursor: first.nextCursor },
        alice,
      );
      assert.deepEqual(
        last.rows.map((savedFilter) => savedFilter.title),
        ["0"],
      );
      assert.equal(last.nextCursor, null);
      assert.equal(
        (yield* savedFilters.list({}, alice)).rows[0]?.title,
        "New arrival",
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("saved-filter search finds older filters across title, notes, dates and ZIP using every token", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      const target = yield* savedFilters.save(
        {
          ...input,
          title: "Airport Focus",
          body: "Amber findings",
          filters: { from: "2016-01-03", to: "2016-02-27", zip: "10001" },
        },
        alice,
      );
      yield* sql`UPDATE app.user_saved_filters SET updated_at = '2026-01-01T00:00:00Z'::timestamptz`;
      for (let index = 0; index < 30; index++) {
        yield* savedFilters.save(
          {
            ...input,
            id: randomUUID(),
            title: `Other ${index}`,
          },
          alice,
        );
      }
      assert.equal(
        (yield* savedFilters.list({}, alice)).rows.some(
          (row) => row.id === target.id,
        ),
        false,
      );
      for (const q of [
        "FOCUS",
        "amber",
        "2016-01-03",
        "2016-02-27",
        "10001",
        "  fOcUs\tAMBER\n2016-01 2016-02 10001  ",
      ]) {
        const page = yield* savedFilters.list({ q }, alice);
        assert.deepEqual(
          page.rows.map((row) => row.id),
          [target.id],
          q,
        );
        assert.equal(page.nextCursor, null);
      }
      assert.deepEqual(
        (yield* savedFilters.list({ q: "focus missing" }, alice)).rows,
        [],
      );
      assert.deepEqual(
        yield* savedFilters.list({ q: " \t\n " }, alice),
        yield* savedFilters.list({}, alice),
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("saved-filter search treats wildcard characters and SQL text as literal substrings", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters } = yield* lakebaseFixture;
      const target = yield* savedFilters.save(
        {
          ...input,
          title: "100% target_rate \\vendor's",
        },
        alice,
      );
      yield* savedFilters.save(
        {
          ...input,
          id: randomUUID(),
          title: "100X targetXrate vendors",
        },
        alice,
      );
      for (const q of ["%", "_", "\\vendor", "vendor's", "100% target_rate"]) {
        assert.deepEqual(
          (yield* savedFilters.list({ q }, alice)).rows.map((row) => row.id),
          [target.id],
          q,
        );
      }
      assert.deepEqual(
        (yield* savedFilters.list({ q: "' OR 1=1 --" }, alice)).rows,
        [],
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("saved-filter search paginates only matching rows while preserving pins and microsecond ties", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      const inputs = Array.from({ length: 58 }, (_, index) => ({
        ...input,
        id: randomUUID(),
        title: String(index),
        body: index % 2 === 0 ? "Matching notes" : "Other notes",
      }));
      yield* Effect.forEach(inputs, (savedFilter) =>
        savedFilters.save(savedFilter, alice),
      );
      yield* sql`UPDATE app.user_saved_filters SET pinned = title::int < 30,
        updated_at = '2026-11-13T10:00:00Z'::timestamptz +
          (title::int % 3) * INTERVAL '1 microsecond'`;
      const expected = inputs
        .filter((savedFilter) => savedFilter.body === "Matching notes")
        .sort(
          (a, b) =>
            Number(Number(b.title) < 30) - Number(Number(a.title) < 30) ||
            (Number(b.title) % 3) - (Number(a.title) % 3) ||
            b.id.localeCompare(a.id),
        );
      const first = yield* savedFilters.list({ q: "MATCHING notes" }, alice);
      assert.equal(first.rows.length, 24);
      assert.ok(first.nextCursor);
      assert.match(first.nextCursor.updatedAt, /\.\d{6}Z$/);
      const second = yield* savedFilters.list(
        {
          q: "MATCHING notes",
          cursor: first.nextCursor,
        },
        alice,
      );
      assert.equal(second.rows.length, 5);
      assert.equal(second.nextCursor, null);
      assert.deepEqual(
        [...first.rows, ...second.rows].map((row) => row.id),
        expected.map((row) => row.id),
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("saved-filter IDs hydrate current versions beyond the first page and compose with search and cursor", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters, sql } = yield* lakebaseFixture;
      const recent = yield* savedFilters.save(input, alice);
      const changed = yield* savedFilters.save(
        {
          ...recent,
          title: "Fresh title",
          body: "Updated notes",
        },
        alice,
      );
      const removed = yield* savedFilters.save(
        { ...input, id: randomUUID() },
        alice,
      );
      yield* savedFilters.remove(removed.id, removed.version, alice);
      yield* sql`UPDATE app.user_saved_filters SET updated_at = '2026-01-01T00:00:00Z'::timestamptz`;
      for (let index = 0; index < 30; index++) {
        yield* savedFilters.save(
          {
            ...input,
            id: randomUUID(),
            title: `Other ${index}`,
          },
          alice,
        );
      }
      const first = yield* savedFilters.list({}, alice);
      assert.ok(first.nextCursor);
      assert.equal(
        first.rows.some((row) => row.id === recent.id),
        false,
      );
      const [newest, next] = first.rows;
      assert.ok(newest && next);
      const ids = [recent.id, removed.id, randomUUID(), newest.id, next.id];
      const hydrated = yield* savedFilters.list({ ids }, alice);
      assert.equal(hydrated.rows.length, 3);
      assert.equal(hydrated.nextCursor, null);
      assert.equal(
        hydrated.rows.find((row) => row.id === recent.id)?.title,
        changed.title,
      );
      assert.equal(
        hydrated.rows.find((row) => row.id === recent.id)?.version,
        2,
      );
      assert.deepEqual(
        (yield* savedFilters.list(
          {
            ids,
            q: "fresh notes",
            cursor: first.nextCursor,
          },
          alice,
        )).rows.map((row) => row.id),
        [recent.id],
      );
      assert.deepEqual(
        (yield* savedFilters.list({ ids, q: "absent" }, alice)).rows,
        [],
      );
      for (const ids of [[], [removed.id, randomUUID()]]) {
        assert.deepEqual(yield* savedFilters.list({ ids }, alice), {
          rows: [],
          nextCursor: null,
        });
      }
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("private filters require identity and stay isolated across reads, writes and retries", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters } = yield* lakebaseFixture;
      const draft = { ...input, visibility: "private" as const };
      assert.equal(
        (yield* Effect.flip(savedFilters.save(draft, null)))._tag,
        "PermissionDenied",
      );
      const missingId = { id: " ", author: alice.author };
      assert.equal(
        (yield* Effect.flip(savedFilters.save(draft, missingId)))._tag,
        "PermissionDenied",
      );
      assert.equal(
        (yield* Effect.flip(savedFilters.save(input, null)))._tag,
        "PermissionDenied",
      );
      const saved = yield* savedFilters.save(draft, alice);
      assert.equal(saved.is_owner, true);
      assert.deepEqual(saved.author, alice.author);
      assert.deepEqual(yield* savedFilters.save(draft, alice), saved);
      assert.deepEqual(
        (yield* savedFilters.list({}, { ...alice, author: null })).rows,
        [saved],
      );
      assert.equal(
        (yield* Effect.flip(savedFilters.save(input, other)))._tag,
        "SavedFilterNotFound",
      );
      for (const viewer of [null, other, missingId]) {
        for (const search of [{}, { ids: [saved.id] }, { q: "alice" }])
          assert.deepEqual((yield* savedFilters.list(search, viewer)).rows, []);
        for (const operation of [
          savedFilters.save({ ...saved, visibility: "shared" }, viewer),
          savedFilters.pin(
            saved.id,
            { version: saved.version, pinned: true },
            viewer,
          ),
          savedFilters.remove(saved.id, saved.version, viewer),
        ])
          assert.equal(
            (yield* Effect.flip(operation))._tag,
            "SavedFilterNotFound",
          );
      }
      const pinned = yield* savedFilters.pin(
        saved.id,
        { version: saved.version, pinned: true },
        alice,
      );
      yield* savedFilters.remove(saved.id, pinned.version, alice);
      yield* savedFilters.remove(saved.id, pinned.version, alice);
      assert.equal(
        (yield* Effect.flip(
          savedFilters.remove(saved.id, pinned.version, other),
        ))._tag,
        "SavedFilterNotFound",
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("shared filters are searchable and read-only for everyone except the creator", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters } = yield* lakebaseFixture;
      const saved = yield* savedFilters.save(
        { ...input, visibility: "private" },
        alice,
      );
      const shared = yield* savedFilters.save(
        { ...saved, visibility: "shared" },
        alice,
      );
      assert.equal(shared.is_owner, true);
      for (const q of ["ALICE Jones", "aJ@Example.org saved"]) {
        assert.deepEqual((yield* savedFilters.list({ q }, other)).rows, [
          { ...shared, is_owner: false },
        ]);
      }
      for (const viewer of [other, null]) {
        for (const operation of [
          savedFilters.save({ ...shared, body: "A teammate's note" }, viewer),
          savedFilters.save({ ...shared, visibility: "private" }, viewer),
          savedFilters.pin(
            shared.id,
            { version: shared.version, pinned: true },
            viewer,
          ),
          savedFilters.remove(shared.id, shared.version, viewer),
        ])
          assert.equal(
            (yield* Effect.flip(operation))._tag,
            "PermissionDenied",
          );
      }
      assert.deepEqual((yield* savedFilters.list({}, alice)).rows, [shared]);
      const hidden = yield* savedFilters.save(
        { ...shared, visibility: "private" },
        alice,
      );
      assert.equal(hidden.is_owner, true);
      assert.deepEqual(
        (yield* savedFilters.list({ ids: [saved.id] }, other)).rows,
        [],
      );
      assert.equal(
        (yield* Effect.flip(savedFilters.save(shared, other)))._tag,
        "SavedFilterNotFound",
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});

test("only the creator can replay writes to a shared filter", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { savedFilters } = yield* lakebaseFixture;
      const saved = yield* savedFilters.save(input, alice);
      assert.equal(
        (yield* Effect.flip(savedFilters.save(input, other)))._tag,
        "PermissionDenied",
      );
      const edit = { ...saved, title: "Updated title" };
      const edited = yield* savedFilters.save(edit, alice);
      assert.equal(
        (yield* Effect.flip(savedFilters.save(edit, other)))._tag,
        "PermissionDenied",
      );
      const pin = { version: edited.version, pinned: true };
      const pinned = yield* savedFilters.pin(saved.id, pin, alice);
      assert.equal(
        (yield* Effect.flip(savedFilters.pin(saved.id, pin, other)))._tag,
        "PermissionDenied",
      );
      yield* savedFilters.remove(saved.id, pinned.version, alice);
      assert.equal(
        (yield* Effect.flip(
          savedFilters.remove(saved.id, pinned.version, other),
        ))._tag,
        "SavedFilterNotFound",
      );
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});
