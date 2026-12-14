import { observeRead } from "@effective-analytics/lakehouse";
import { Effect, Layer, Predicate, type Schema } from "effect";
import {
  HttpEffect,
  type HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { isSqlError } from "effect/sql/SqlError";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { Q } from "@effective-analytics/query";
import { respond } from "@effective-analytics/query/http/server";
import type { Report } from "@effective-analytics/query/http";
import { makeReader, type local } from "./read.js";
import { api, records, preview } from "./report.js";

// @workflow
import { Config } from "effect";
import { reviewHandlers } from "./workflow/store.js";
// @end
const reports = HttpApiBuilder.group(api, "reports", (group) =>
  Effect.gen(function* () {
    const { prepare, mode, startup } = yield* makeReader;
    const policy = {
      classifyError: (error: unknown) =>
        Predicate.isTagged(error, "PermissionDenied") ||
        (isSqlError(error) && DatabricksClient.isStatementDenied(error))
          ? (403 as const)
          : (502 as const),
    };
    const headers = HttpServerResponse.setHeaders({
      "cache-control": "no-store",
      "x-report-source": mode,
    });
    function* serve<C extends Report, E, R>(
      report: C & {
        readonly contract: {
          readonly input: Schema.Codec<C["contract"]["input"]["Type"], unknown>;
        };
        readonly success: Schema.Codec<
          readonly C["contract"]["row"]["Type"][],
          unknown
        >;
      },
      execute: (
        session: Effect.Success<typeof local>,
        input: C["contract"]["input"]["Type"],
      ) => Effect.Effect<readonly C["contract"]["row"]["Type"][], E, R>,
    ) {
      const read = yield* prepare(execute, {
        name: report.endpoint.identifier,
        input: report.contract.input,
        success: report.success,
      });
      return ({
        request,
        payload,
      }: {
        request: HttpServerRequest.HttpServerRequest;
        payload: C["contract"]["input"]["Type"];
      }) => {
        const rows = read(request.headers, payload);
        if (mode === "demo")
          return respond(report, rows, policy).pipe(Effect.map(headers));
        const requestId = crypto.randomUUID();
        const observed = observeRead(rows, {
          report: report.endpoint.identifier,
          requestId,
        });
        return HttpEffect.appendPreResponseHandler((_, response) =>
          Effect.succeed(
            HttpServerResponse.setHeader(
              headers(response),
              "x-report-id",
              requestId,
            ),
          ),
        ).pipe(Effect.andThen(respond(report, observed, policy)));
      };
    }
    // @workflow
    const host = yield* Config.String("APP_BIND_HOST").pipe(
      Config.withDefault("127.0.0.1"),
    );
    const workflow = yield* reviewHandlers(
      mode === "demo" && host === "127.0.0.1",
    );
    // @end
    return group.handleAll({
      warehouseStatus: ({ request }) =>
        HttpEffect.appendPreResponseHandler((_, response) =>
          Effect.succeed(headers(response)),
        ).pipe(
          Effect.andThen(startup(request.headers)),
          Effect.mapError(() => new HttpApiError.Forbidden({})),
        ),
      // @workflow
      ...workflow,
      // @end
      records: yield* serve(records, ({ run, provider }, input) =>
        run(Q.provide(preview, provider), input),
      ),
    });
  }),
);
export const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(reports));
