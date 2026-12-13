import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Effect, Option } from "effect";
import { isSqlError } from "effect/sql/SqlError";
import { localReport, liveReport, parseFilters } from "./report.js";
import { page } from "./page.js";

const css = readFileSync(new URL("./style.css", import.meta.url));
const mode = process.env.COFFEE_SOURCE ?? "demo";
if (mode !== "demo" && mode !== "databricks" && mode !== "databricks-user")
  throw new Error("COFFEE_SOURCE must be demo, databricks or databricks-user");

const host = process.env.APP_BIND_HOST ?? "127.0.0.1";
const port = Number(process.env.DATABRICKS_APP_PORT ?? 3080);

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* mode === "demo" ? localReport : liveReport(mode);
      const server = createServer((request, response) => {
        const url = URL.parse(request.url ?? "/", "http://localhost");
        if (request.method === "GET" && url?.pathname === "/style.css") {
          response.writeHead(200, { "Content-Type": "text/css" }).end(css);
          return;
        }
        if (request.method !== "GET" || url?.pathname !== "/") {
          response.writeHead(404).end();
          return;
        }
        const filters = parseFilters(url.searchParams);
        if (Option.isNone(filters)) {
          response
            .writeHead(400, { "Content-Type": "text/plain" })
            .end("Choose a valid day and drink. Go back to edit the filters.");
          return;
        }
        const input = filters.value;
        const controller = new AbortController();
        response.once("close", () => controller.abort());
        void Effect.runPromise(Effect.result(run(input.day, request.headers)), {
          signal: controller.signal,
        })
          .then((result) => {
            if (result._tag === "Failure") {
              const error = result.failure;
              if (
                error._tag === "PermissionDenied" ||
                (isSqlError(error) &&
                  (error.reason._tag === "AuthorizationError" ||
                    error.reason._tag === "AuthenticationError"))
              ) {
                response
                  .writeHead(403, { "Cache-Control": "no-store" })
                  .end("You need permission to read this report.");
                return;
              }
              throw error;
            }
            response
              .writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
              })
              .end(page(input, result.success));
          })
          .catch(() => {
            if (!controller.signal.aborted)
              response
                .writeHead(503)
                .end("Sales report unavailable. Please try again.");
          });
      });
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(port, host, () =>
              process.stdout.write(
                `Coffee Shop (${mode}) on http://${host}:${port}\n`,
              ),
            );
            const stop = () => server.close(() => resolve());
            process.once("SIGINT", stop);
            process.once("SIGTERM", stop);
          }),
      );
    }),
  ),
);
