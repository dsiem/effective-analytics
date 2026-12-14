import { reportSource } from "../read.js";
import { mkdirSync } from "node:fs";
import { Config, Effect, Schema } from "effect";
import {
  HttpEffect,
  type HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { allowsWrite } from "@effective-analytics/workbench-core/collaboration-http";
import { connectReviews } from "./hosted.js";
import { HttpApiError } from "effect/http-api";
import { matches, Ticket, type Change, type ReviewQueue } from "./api.js";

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

type Request = HttpServerRequest.HttpServerRequest;

export const reviewHandlers = Effect.gen(function* () {
  const mode = yield* reportSource;
  const host = yield* Config.String("APP_BIND_HOST").pipe(
    Config.withDefault("127.0.0.1"),
  );
  const app = yield* Config.String("DATABRICKS_APP_NAME").pipe(
    Config.withDefault(""),
  );
  const endpoint = yield* Config.String("REVIEW_DATA_API_URL").pipe(
    Config.withDefault(""),
  );
  const disabled = Effect.fail(new HttpApiError.Forbidden({}));
  const store = yield* Effect.gen(function* () {
    if (mode === "viewer" && app && endpoint.trim())
      return yield* connectReviews(endpoint);
    if (mode !== "demo" || app || host !== "127.0.0.1") return undefined;
    yield* database(() => mkdirSync(".local", { recursive: true }));
    const local = yield* openReviews(".local/reviews.sqlite");
    return {
      list: Effect.map(local.list, (tickets): typeof ReviewQueue.Type => ({
        tickets,
        reviewers: null,
      })),
      save: local.save,
    };
  });
  const privateResponse = HttpEffect.appendPreResponseHandler((_, response) =>
    Effect.succeed(
      HttpServerResponse.setHeader(response, "cache-control", "no-store"),
    ),
  );
  return {
    list: () =>
      privateResponse.pipe(Effect.andThen(store ? store.list : disabled)),
    save: ({ payload, request }: { payload: Change; request: Request }) => {
      const json =
        request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ===
        "application/json";
      return privateResponse.pipe(
        Effect.andThen(
          store && json && allowsWrite(request)
            ? store.save(payload)
            : disabled,
        ),
      );
    },
  };
});
