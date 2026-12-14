import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { withLakebase, asBob, viewer } from "./lakebase-fixture.js";
import { initializeAppSchema } from "../../scripts/lakebase-schema.js";
import type {
  SavedFilter,
  SavedFilterSearch,
} from "@effective-analytics/taxi-contracts/saved-filters";

const input = {
  id: "1b7f2115-e891-46a7-a3ad-c26405b2f5a2",
  title: "A saved filter",
  body: "",
  filters: {},
  version: null,
  visibility: "shared" as const,
};

test("invalid saved filter commands fail before changing stored filters", async () => {
  await withLakebase(({ savedFilters }) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        savedFilters.save({ ...input, title: " " }),
      );
      assert.equal(error._tag, "InvalidRequest");
      assert.deepEqual((yield* savedFilters.list({})).rows, []);
      const created = yield* savedFilters.save(input);
      const invalid = yield* Effect.flip(
        savedFilters.pin({ id: created.id, version: 0, pinned: true }),
      );
      assert.equal(invalid._tag, "InvalidRequest");
      assert.deepEqual((yield* savedFilters.list({})).rows, [created]);
    }),
  );
});

test("saved filters support retries, reject stale writes and stay deleted", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      const created = yield* savedFilters.save(input);
      assert.deepEqual(yield* savedFilters.save(input), created);
      yield* initializeAppSchema(sql);
      assert.deepEqual((yield* savedFilters.list({})).rows, [created]);
      assert.equal(created.version, 1);
      assert.equal(created.pinned, false);
      const duplicate = yield* Effect.result(
        savedFilters.save({ ...input, title: "Duplicate" }),
      );
      assert.ok(
        duplicate._tag === "Failure" &&
          duplicate.failure._tag === "SavedFilterConflict",
      );

      const edits = yield* Effect.all(
        [
          savedFilters
            .save({ ...created, title: "First editor" })
            .pipe(Effect.result),
          savedFilters
            .save({ ...created, title: "Second editor" })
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
      const current = (yield* savedFilters.list({})).rows[0];
      assert.ok(current);
      assert.equal(current.version, 2);
      assert.equal(current.title, successes[0]?.success.title);
      assert.deepEqual(
        yield* savedFilters.save({ ...created, title: current.title }),
        current,
      );

      const stalePin = yield* Effect.result(
        savedFilters.pin({ id: created.id, version: 1, pinned: true }),
      );
      assert.ok(
        stalePin._tag === "Failure" &&
          stalePin.failure._tag === "SavedFilterConflict",
      );
      const pinned = yield* savedFilters.pin({
        id: current.id,
        version: current.version,
        pinned: true,
      });
      assert.equal(pinned.title, current.title);
      assert.equal(pinned.body, current.body);
      assert.deepEqual(pinned.filters, current.filters);
      assert.equal(pinned.pinned, true);
      assert.equal(pinned.version, 3);
      assert.deepEqual(
        yield* savedFilters.pin({
          id: current.id,
          version: current.version,
          pinned: true,
        }),
        pinned,
      );

      // Matching content cannot turn a pin into a replayed edit.
      const unchangedEdit = yield* Effect.result(savedFilters.save(current));
      assert.ok(
        unchangedEdit._tag === "Failure" &&
          unchangedEdit.failure._tag === "SavedFilterConflict",
      );

      const staleEdit = yield* Effect.result(
        savedFilters.save({ ...current, body: "Stale draft" }),
      );
      assert.ok(
        staleEdit._tag === "Failure" &&
          staleEdit.failure._tag === "SavedFilterConflict",
      );
      const staleDelete = yield* Effect.result(savedFilters.remove(current));
      assert.ok(
        staleDelete._tag === "Failure" &&
          staleDelete.failure._tag === "SavedFilterConflict",
      );
      const updated = yield* savedFilters.save({
        ...pinned,
        body: "Latest draft",
      });
      assert.equal(updated.pinned, true);
      yield* savedFilters.remove(updated);
      yield* savedFilters.remove(updated);
      for (const operation of [
        savedFilters.save(input),
        savedFilters.save({ ...updated, body: "Deleted draft" }),
        savedFilters.pin({
          id: updated.id,
          version: updated.version,
          pinned: false,
        }),
        savedFilters.remove({ id: updated.id, version: current.version }),
      ]) {
        const result = yield* Effect.result(operation);
        assert.ok(
          result._tag === "Failure" &&
            result.failure._tag === "SavedFilterNotFound",
        );
      }
      assert.deepEqual(yield* savedFilters.list({}), {
        rows: [],
        nextCursor: null,
      });
    }),
  );
});

test("paging through more than 200 saved filters preserves pins, timestamp precision, and ties", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      assert.deepEqual(yield* savedFilters.list({}), {
        rows: [],
        nextCursor: null,
      });
      const inputs = Array.from({ length: 217 }, (_, index) => ({
        ...input,
        id: randomUUID(),
        title: String(index),
      }));
      yield* Effect.forEach(inputs, (savedFilter) =>
        savedFilters.save(savedFilter),
      );
      yield* sql`UPDATE ea_collaboration.saved_filters SET pinned = title::int < 26,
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
        const page = yield* savedFilters.list(search);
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
    }),
  );
});

test("continuation survives deletion of the boundary saved filter and ignores newer inserts", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      for (let index = 0; index < 25; index++) {
        yield* savedFilters.save({
          ...input,
          id: randomUUID(),
          title: String(index),
        });
      }
      yield* sql`UPDATE ea_collaboration.saved_filters SET updated_at = '2026-11-13T10:00:00Z'::timestamptz
        + title::int * INTERVAL '1 second'`;
      const first = yield* savedFilters.list({});
      assert.ok(first.nextCursor);
      const boundary = first.rows.at(-1);
      assert.ok(boundary);
      yield* savedFilters.remove(boundary);
      assert.equal((yield* savedFilters.list({})).nextCursor, null);
      const arrival = yield* savedFilters.save({
        ...input,
        id: randomUUID(),
        title: "New arrival",
      });
      yield* sql`UPDATE ea_collaboration.saved_filters SET updated_at = '2026-11-14T00:00:00Z'::timestamptz WHERE id = ${arrival.id}::uuid`;
      const last = yield* savedFilters.list({ cursor: first.nextCursor });
      assert.deepEqual(
        last.rows.map((savedFilter) => savedFilter.title),
        ["0"],
      );
      assert.equal(last.nextCursor, null);
      assert.equal(
        (yield* savedFilters.list({})).rows[0]?.title,
        "New arrival",
      );
    }),
  );
});

test("saved-filter search finds older filters across title, notes, dates and ZIP using every token", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      const target = yield* savedFilters.save({
        ...input,
        title: "Airport Focus",
        body: "Amber findings",
        filters: { from: "2016-01-03", to: "2016-02-27", zip: "10001" },
      });
      yield* sql`UPDATE ea_collaboration.saved_filters SET updated_at = '2026-01-01T00:00:00Z'::timestamptz`;
      for (let index = 0; index < 30; index++) {
        yield* savedFilters.save({
          ...input,
          id: randomUUID(),
          title: `Other ${index}`,
        });
      }
      assert.equal(
        (yield* savedFilters.list({})).rows.some((row) => row.id === target.id),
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
        const page = yield* savedFilters.list({ q });
        assert.deepEqual(
          page.rows.map((row) => row.id),
          [target.id],
          q,
        );
        assert.equal(page.nextCursor, null);
      }
      assert.deepEqual(
        (yield* savedFilters.list({ q: "focus missing" })).rows,
        [],
      );
      assert.deepEqual(
        yield* savedFilters.list({ q: " \t\n " }),
        yield* savedFilters.list({}),
      );
    }),
  );
});

test("saved-filter search treats wildcard characters and SQL text as literal substrings", async () => {
  await withLakebase(({ savedFilters }) =>
    Effect.gen(function* () {
      const target = yield* savedFilters.save({
        ...input,
        title: "100% target_rate \\vendor's",
      });
      yield* savedFilters.save({
        ...input,
        id: randomUUID(),
        title: "100X targetXrate vendors",
      });
      for (const q of ["%", "_", "\\vendor", "vendor's", "100% target_rate"]) {
        assert.deepEqual(
          (yield* savedFilters.list({ q })).rows.map((row) => row.id),
          [target.id],
          q,
        );
      }
      assert.deepEqual(
        (yield* savedFilters.list({ q: "' OR 1=1 --" })).rows,
        [],
      );
    }),
  );
});

test("saved-filter search paginates only matching rows while preserving pins and microsecond ties", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      const inputs = Array.from({ length: 58 }, (_, index) => ({
        ...input,
        id: randomUUID(),
        title: String(index),
        body: index % 2 === 0 ? "Matching notes" : "Other notes",
      }));
      yield* Effect.forEach(inputs, (savedFilter) =>
        savedFilters.save(savedFilter),
      );
      yield* sql`UPDATE ea_collaboration.saved_filters SET pinned = title::int < 30,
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
      const first = yield* savedFilters.list({ q: "MATCHING notes" });
      assert.equal(first.rows.length, 24);
      assert.ok(first.nextCursor);
      assert.match(first.nextCursor.updatedAt, /\.\d{6}Z$/);
      const second = yield* savedFilters.list({
        q: "MATCHING notes",
        cursor: first.nextCursor,
      });
      assert.equal(second.rows.length, 5);
      assert.equal(second.nextCursor, null);
      assert.deepEqual(
        [...first.rows, ...second.rows].map((row) => row.id),
        expected.map((row) => row.id),
      );
    }),
  );
});

test("saved-filter IDs hydrate current versions beyond the first page and compose with search and cursor", async () => {
  await withLakebase(({ savedFilters, sql }) =>
    Effect.gen(function* () {
      const recent = yield* savedFilters.save(input);
      const changed = yield* savedFilters.save({
        ...recent,
        title: "Fresh title",
        body: "Updated notes",
      });
      const removed = yield* savedFilters.save({ ...input, id: randomUUID() });
      yield* savedFilters.remove(removed);
      yield* sql`UPDATE ea_collaboration.saved_filters SET updated_at = '2026-01-01T00:00:00Z'::timestamptz`;
      for (let index = 0; index < 30; index++) {
        yield* savedFilters.save({
          ...input,
          id: randomUUID(),
          title: `Other ${index}`,
        });
      }
      const first = yield* savedFilters.list({});
      assert.ok(first.nextCursor);
      assert.equal(
        first.rows.some((row) => row.id === recent.id),
        false,
      );
      const [newest, next] = first.rows;
      assert.ok(newest && next);
      const ids = [recent.id, removed.id, randomUUID(), newest.id, next.id];
      const hydrated = yield* savedFilters.list({ ids });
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
        (yield* savedFilters.list({
          ids,
          q: "fresh notes",
          cursor: first.nextCursor,
        })).rows.map((row) => row.id),
        [recent.id],
      );
      assert.deepEqual(
        (yield* savedFilters.list({ ids, q: "absent" })).rows,
        [],
      );
      for (const ids of [[], [removed.id, randomUUID()]]) {
        assert.deepEqual(yield* savedFilters.list({ ids }), {
          rows: [],
          nextCursor: null,
        });
      }
    }),
  );
});

test("private filters require a viewer and stay isolated across reads, writes and retries", async () => {
  await withLakebase(({ savedFilters: filters }) =>
    Effect.gen(function* () {
      const draft = { ...input, visibility: "private" as const };
      const anonymous = Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        viewer(""),
      );
      for (const op of [filters.save(draft), filters.save(input)])
        assert.equal(
          (yield* op.pipe(anonymous, Effect.flip))._tag,
          "PermissionDenied",
        );
      const saved = yield* filters.save(draft);
      assert.equal(saved.is_owner, true);
      assert.deepEqual(saved.author, {
        name: "Alice Jones",
        email: "aj@example.org",
      });
      assert.deepEqual(yield* filters.save(draft), saved);
      for (const search of [{}, { ids: [saved.id] }, { q: "alice" }])
        assert.deepEqual((yield* filters.list(search).pipe(asBob)).rows, []);
      for (const op of [
        filters.save(input),
        filters.save({ ...saved, visibility: "shared" }),
        filters.pin({ id: saved.id, version: 1, pinned: true }),
        filters.remove({ id: saved.id, version: 1 }),
      ])
        assert.equal(
          (yield* Effect.flip(asBob(op)))._tag,
          "SavedFilterNotFound",
        );
      assert.deepEqual((yield* filters.list({})).rows, [saved]);
    }),
  );
});

test("sharing allows search and reading while changes and matching retries remain owner-only", async () => {
  await withLakebase(({ savedFilters: filters }) =>
    Effect.gen(function* () {
      const saved = yield* filters.save(input);
      assert.equal(
        (yield* Effect.flip(asBob(filters.save(input))))._tag,
        "PermissionDenied",
      );
      const edit = { ...saved, title: "Updated saved filter" };
      const shared = yield* filters.save(edit);
      for (const q of ["ALICE Jones", "aJ@Example.org saved"])
        assert.deepEqual((yield* filters.list({ q }).pipe(asBob)).rows, [
          { ...shared, is_owner: false },
        ]);
      const pin = { version: shared.version, pinned: true };
      for (const op of [
        filters.save(edit),
        filters.save({ ...shared, body: "changed" }),
        filters.save({ ...shared, visibility: "private" }),
        filters.pin({ id: shared.id, ...pin }),
        filters.remove(shared),
      ])
        assert.equal((yield* Effect.flip(asBob(op)))._tag, "PermissionDenied");
      const pinned = yield* filters.pin({ id: shared.id, ...pin });
      assert.equal(
        (yield* Effect.flip(asBob(filters.pin({ id: shared.id, ...pin }))))
          ._tag,
        "PermissionDenied",
      );
      const hidden = yield* filters.save({ ...pinned, visibility: "private" });
      assert.deepEqual(
        (yield* filters.list({ ids: [saved.id] }).pipe(asBob)).rows,
        [],
      );
      assert.equal(
        (yield* Effect.flip(asBob(filters.save(shared))))._tag,
        "SavedFilterNotFound",
      );
      yield* filters.remove(hidden);
      assert.equal(
        (yield* Effect.flip(asBob(filters.remove(hidden))))._tag,
        "SavedFilterNotFound",
      );
    }),
  );
});
