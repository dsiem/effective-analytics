import { Q, Scalar } from "@effective-analytics/query";
import { report } from "@effective-analytics/query/http";
import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiError,
} from "effect/http-api";
import { Records } from "./fields.js";

// @workflow
import { reviews, write } from "./workflow/api.js";
// @end
export const title = "Studio dispatches";
export const limit = 250;
export const refreshHeader = "x-report-refresh";
const source = Q.from(Records);
export type SourceRow = Q.Row<typeof source>;
export const preview = source.pipe(Q.take(Q.literal(Scalar.int4, limit)));
export type Input = Q.Input<typeof preview>;
export const initial: Input = {};
export type Row = Q.Row<typeof preview>;

export const records = report("records", preview);
const warehouseStatus = HttpApiEndpoint.get(
  "warehouseStatus",
  "/warehouse-status",
  {
    success: Schema.Literals(["waiting", "starting", "done"]),
    error: HttpApiError.Forbidden,
  },
);
export const api = HttpApi.make("app").add(
  HttpApiGroup.make("reports")
    .add(records.endpoint)
    .add(warehouseStatus)
    // @workflow
    .add(reviews, write)
    // @end
    .prefix("/api"),
);
