import { Effect } from "effect";
import { Provider, Q, Report } from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { DatabricksClient } from "@effective-analytics/sql-warehouse";
import { makeReport } from "./service.js";
import { Orders, report } from "./report.js";

const catalog = "samples";
const table = ["tpch", "orders"] as const;
export const sourceName = [catalog, ...table].join(".");

export const live = Effect.gen(function* () {
  const sql = yield* DatabricksClient.fromEnv({
    byteLimit: 256 * 1024,
    queryTimeout: "60 seconds",
  });
  const compute = Databricks.make(sql, { catalogs: { sales: catalog } });
  const source = Provider.table(Orders, "sales", table);
  return yield* makeReport(Report.prepare(compute, Q.provide(report, source)));
});
