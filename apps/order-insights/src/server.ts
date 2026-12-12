import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Effect, Schema } from "effect";
import {
  HttpServer,
  HttpServerRequest,
  HttpServerResponse as Response,
} from "effect/http";
import { parseFilters } from "./report.js";
import { page, type Source } from "./page.js";
import type { Reader } from "./service.js";

export const serve = (source: Source, run: Reader) =>
  Effect.gen(function* () {
    const host = yield* Config.NonEmptyString("APP_BIND_HOST").pipe(
      Config.withDefault("127.0.0.1"),
    );
    const port = yield* Config.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65535 })),
      "DATABRICKS_APP_PORT",
    ).pipe(Config.withDefault(3080));
    const server = yield* NodeHttpServer.make(createServer, {
      host,
      port,
      gracefulShutdownTimeout: "5 seconds",
    });
    const handle = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = URL.parse(request.url, "http://localhost");
      if (request.method !== "GET") return Response.empty({ status: 405 });
      if (url?.pathname === "/healthz") return Response.text("ok");
      if (url?.pathname !== "/") return Response.empty({ status: 404 });

      const html = (status: number, body: string) =>
        Response.text(body, {
          status,
          contentType: "text/html; charset=utf-8",
          headers: {
            "cache-control": "no-store",
            ...(status === 503 && { "retry-after": "5" }),
          },
        });
      const { filters, error, field } = parseFilters(url.searchParams);
      if (error) return html(400, page(filters, source, { error, field }));
      if (source.engine === "Databricks SQL" && !url.searchParams.size)
        return html(200, page(filters, source, { landing: true }));
      return yield* run(filters).pipe(
        Effect.map((result) => html(200, page(filters, source, result))),
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* Effect.logWarning(
              "Order report failed",
              "reason" in error ? error.reason : error._tag,
            );
            if (error._tag === "AccessDenied")
              return html(
                403,
                page(filters, source, {
                  error:
                    "The app cannot access orders. Ask the app owner to check credentials and warehouse and table permissions.",
                }),
              );
            if (error._tag === "InvalidReport")
              return html(
                500,
                page(filters, source, {
                  error:
                    "The report does not match its data source. Ask the app owner to check the table and column definitions.",
                }),
              );
            if (error._tag === "TooManyGroups")
              return html(
                422,
                page(filters, source, {
                  error:
                    "Too many groups to display. Choose a shorter date range.",
                }),
              );
            return html(
              503,
              page(filters, source, {
                error:
                  error._tag === "Busy"
                    ? "The warehouse is busy. Apply the filters again in a moment."
                    : "Orders are temporarily unavailable. Apply the filters again in a moment.",
              }),
            );
          }),
        ),
      );
    });
    yield* server.serve(Effect.interruptible(handle));
    yield* Effect.log(
      `Order insights (${source.engine}) on ${HttpServer.formatAddress(server.address)}`,
    );
    return yield* Effect.never;
  });
