import { Effect, Layer, Schema } from "effect";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";
import { HttpEffect, HttpServerResponse } from "effect/http";
import type { SqlClient } from "effect/sql/SqlClient";
import { postgresFailure } from "@dsiem/workbench-core/errors";
import { Draft, Queue, Revision, Ticket } from "../../shared/tickets.js";
import { BrowserWrites, BrowserWritesLive } from "./api-boundary.js";
import { Lakebase } from "./lakebase.js";
import { Settings } from "./settings.js";

const unavailable = Schema.Struct({
  reason: Schema.Literal("unavailable"),
}).pipe(HttpApiSchema.status(503));
const conflict = Schema.Struct({ reason: Schema.Literal("conflict") }).pipe(
  HttpApiSchema.status(409),
);
const api = HttpApi.make("triage")
  .add(
    HttpApiGroup.make("tickets").add(
      HttpApiEndpoint.get("list", "/api/tickets", {
        success: Queue,
        error: unavailable,
      }),
      HttpApiEndpoint.post("create", "/api/tickets", {
        payload: Draft,
        success: Ticket,
        error: unavailable,
      }),
      HttpApiEndpoint.put("update", "/api/tickets", {
        payload: Revision,
        success: Ticket,
        error: [unavailable, conflict],
      }),
    ),
  )
  .middleware(BrowserWrites);

const columns = (
  sql: SqlClient,
) => sql`id, version, title, description, category, priority, status,
  floor(extract(epoch from updated_at) * 1000)::float8 AS updated`;

export function ticketRoutes() {
  const handlers = HttpApiBuilder.group(api, "tickets", (h) =>
    Effect.gen(function* () {
      const db = yield* Lakebase;
      const settings = yield* Settings;
      const local = !settings.pgHost && !settings.lakebaseEndpoint;
      const failure = postgresFailure("You need permission to access tickets.");
      const offline = () => ({ reason: "unavailable" as const });
      const list: Effect.Effect<typeof Queue.Type, typeof unavailable.Type> =
        local
          ? Effect.succeed({ local, tickets: [] })
          : db
              .use((sql) =>
                sql<Ticket>`SELECT ${columns(sql)} FROM app.tickets ORDER BY updated_at DESC,id DESC`.pipe(
                  Effect.mapError(failure),
                ),
              )
              .pipe(
                Effect.map((tickets) => ({ local, tickets })),
                Effect.mapError(offline),
              );
      return h.handleAll({
        list: () =>
          list.pipe(
            HttpEffect.withPreResponseHandler((_request, response) =>
              Effect.succeed(
                HttpServerResponse.setHeader(
                  response,
                  "Cache-Control",
                  "no-store",
                ),
              ),
            ),
          ),
        create: ({ payload: p }) =>
          db
            .use((sql) =>
              sql<Ticket>`INSERT INTO app.tickets (title,description,category,priority,status)
        VALUES (${p.title},${p.description},${p.category},${p.priority},${p.status})
        RETURNING ${columns(sql)}`.pipe(Effect.mapError(failure)),
            )
            .pipe(
              Effect.mapError(offline),
              Effect.flatMap((rows) =>
                rows[0] ? Effect.succeed(rows[0]) : Effect.fail(offline()),
              ),
            ),
        update: ({ payload: p }) =>
          db
            .use((sql) =>
              sql<Ticket>`UPDATE app.tickets SET title=${p.title},description=${p.description},
        category=${p.category},priority=${p.priority},status=${p.status},version=version+1,updated_at=clock_timestamp()
        WHERE id=${p.id} AND version=${p.version}
        RETURNING ${columns(sql)}`.pipe(Effect.mapError(failure)),
            )
            .pipe(
              Effect.mapError(offline),
              Effect.flatMap((rows) =>
                rows[0]
                  ? Effect.succeed(rows[0])
                  : Effect.fail({ reason: "conflict" as const }),
              ),
            ),
      });
    }),
  );
  return HttpApiBuilder.layer(api).pipe(
    Layer.provide(handlers),
    Layer.provide(BrowserWritesLive),
  );
}
