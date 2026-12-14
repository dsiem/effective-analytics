import { Effect, Layer, Predicate } from "effect";
import { type HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { isSqlError } from "effect/sql/SqlError";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { Q } from "@effective-analytics/query";
import { respond } from "@effective-analytics/query/http/server";
import type { Report } from "@effective-analytics/query/http";
import { makeReader, type local } from "./read.js";
import { api, records, preview } from "./report.js";

const reports = HttpApiBuilder.group(api, "reports", (group) =>
  Effect.gen(function* () {
    const { read, mode } = yield* makeReader;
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
    function serve<C extends Report, E, R>(
      report: C,
      execute: (
        session: Effect.Success<typeof local>,
        input: C["contract"]["input"]["Type"],
      ) => Effect.Effect<readonly C["contract"]["row"]["Type"][], E, R>,
    ) {
      return ({
        request,
        payload,
      }: {
        request: HttpServerRequest.HttpServerRequest;
        payload: C["contract"]["input"]["Type"];
      }) =>
        respond(
          report,
          read(request.headers, (session) => execute(session, payload)),
          policy,
        ).pipe(Effect.map(headers));
    }
    return group.handleAll({
      records: serve(records, ({ run, provider }, input) =>
        run(Q.provide(preview, provider), input),
      ),
    });
  }),
);
export const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(reports));
