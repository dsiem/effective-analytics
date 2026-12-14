import { mkdirSync } from "node:fs";
import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { matches, Ticket, type Change } from "./api.js";

const database = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: () => new HttpApiError.ServiceUnavailable({}),
  });

export const openReviews = Effect.fn("openReviews")(function* (path: string) {
  const { DatabaseSync } = yield* Effect.promise(() => import("node:sqlite"));
  const db = yield* Effect.acquireRelease(
    database(() => new DatabaseSync(path)),
    (db) => Effect.sync(() => db.close()),
  );
  yield* database(() =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY, subject TEXT NOT NULL, reviewer TEXT NOT NULL,
      groupKey TEXT, status TEXT NOT NULL DEFAULT 'Open'
    )`),
  );
  const decode = Schema.decodeUnknownSync(Ticket);
  const list = database(() =>
    db
      .prepare("SELECT * FROM reviews ORDER BY rowid DESC")
      .all()
      .map((row) => decode(row)),
  );
  const save = Effect.fn("saveReview")(function* (change: Change) {
    // The database enforces both transitions, including concurrent retries.
    const row = yield* database(() => {
      if (change._tag === "Submit") {
        db.prepare(
          "INSERT INTO reviews(id, subject, reviewer, groupKey) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
        ).run(change.id, change.subject, change.reviewer, change.groupKey);
      } else {
        db.prepare(
          "UPDATE reviews SET status = ? WHERE id = ? AND status = 'Open'",
        ).run(change.status, change.id);
      }
      const current = db
        .prepare("SELECT * FROM reviews WHERE id = ?")
        .get(change.id);
      return current && decode(current);
    });
    if (!row || !matches(row, change))
      return yield* new HttpApiError.Conflict({});
    return row;
  });
  return { list, save };
});

export const reviewHandlers = Effect.fn("reviewHandlers")(function* (
  enabled: boolean,
) {
  const store = enabled
    ? yield* Effect.gen(function* () {
        yield* database(() => mkdirSync(".local", { recursive: true }));
        return yield* openReviews(".local/reviews.sqlite");
      })
    : undefined;
  const disabled = Effect.fail(new HttpApiError.Forbidden({}));
  return {
    reviews: () => (store ? store.list : disabled),
    write: ({ payload }: { payload: Change }) =>
      store ? store.save(payload) : disabled,
  };
});
