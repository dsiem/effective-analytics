import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigProvider, Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import * as Reactivity from "effect/reactivity/Reactivity";
import { Queue, Ticket } from "../../shared/tickets.js";
import { Lakebase } from "../src/lakebase.js";
import { initializeAppSchema } from "../src/lakebase-schema.js";
import { Settings } from "../src/settings.js";
import { ticketRoutes } from "../src/tickets.js";
import { embeddedPostgres } from "./embedded-postgres.js";

test("ticket HTTP API persists changes, rejects invalid and stale writes, and survives repeated setup", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* initializeAppSchema(sql);
      const app = HttpRouter.toWebHandler(
        ticketRoutes().pipe(
          Layer.provide([
            Layer.succeed(Lakebase, { use: (run) => run(sql) }),
            Settings.layer.pipe(
              Layer.provide(
                Layer.succeed(
                  ConfigProvider.ConfigProvider,
                  ConfigProvider.fromEnvRecord({ PGHOST: "embedded" }),
                ),
              ),
            ),
          ]),
          Layer.provideMerge(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(() => app.dispose()));
      const request = (
        method = "GET",
        data?: unknown,
        headers: Record<string, string> = data
          ? { "Content-Type": "application/json" }
          : {},
      ) =>
        Effect.promise(() =>
          app.handler(
            new Request("http://localhost/api/tickets", {
              method,
              headers,
              ...(data
                ? { body: new TextEncoder().encode(JSON.stringify(data)) }
                : {}),
            }),
          ),
        );
      const draft = {
        title: "Check invoice",
        description: "April's total",
        category: "Billing",
        priority: "High",
        status: "Open",
      };
      const crossOrigin = { Origin: "https://other.example" };
      assert.equal((yield* request("POST", draft, crossOrigin)).status, 415);
      assert.equal(
        (yield* request("POST", draft, {
          ...crossOrigin,
          "Content-Type": "text/plain",
        })).status,
        415,
      );
      for (const invalid of [
        { title: " " },
        { priority: "unknown" },
        { status: "done" },
        { category: "x".repeat(49) },
      ]) {
        const response = yield* request("POST", { ...draft, ...invalid });
        assert.ok(response.status >= 400 && response.status < 500);
      }
      const read = (response: Response) =>
        Effect.promise(async () => {
          assert.equal(response.status, 200);
          return response.json();
        });
      const created = Schema.decodeUnknownSync(Ticket)(
        yield* read(
          yield* request("POST", draft, {
            "Content-Type": "application/json; charset=utf-8",
          }),
        ),
      );
      assert.equal(created.version, 1);
      assert.equal(created.description, draft.description);
      assert.equal(
        (yield* request("PUT", { ...created, status: "Waiting" }, crossOrigin))
          .status,
        415,
      );
      const closed = Schema.decodeUnknownSync(Ticket)(
        yield* read(
          yield* request("PUT", {
            ...created,
            status: "Closed",
            category: "Finance",
          }),
        ),
      );
      assert.equal(closed.status, "Closed");
      assert.equal(closed.category, "Finance");
      assert.equal(
        (yield* request("PUT", { ...created, status: "Waiting" })).status,
        409,
      );
      yield* initializeAppSchema(sql);
      const response = yield* request();
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(Schema.decodeUnknownSync(Queue)(yield* read(response)), {
        local: false,
        tickets: [closed],
      });
      const reopened = Schema.decodeUnknownSync(Ticket)(
        yield* read(yield* request("PUT", { ...closed, status: "Open" })),
      );
      assert.equal(reopened.status, "Open");
      assert.equal(reopened.id, created.id);
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
  );
});
