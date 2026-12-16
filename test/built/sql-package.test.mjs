import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tableFromArrays, tableToIPC } from "apache-arrow";

import { installPacked, productionGraph } from "./install-packed.mjs";

const directory = mkdtempSync(join(tmpdir(), "databricks-sql-package-"));
try {
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        "@effective-analytics/databricks-sql": "file:./databricks-sql.tgz",
        effect: "4.2.1",
      },
    }),
  );
  await installPacked(directory, ["databricks-workspace", "databricks-sql"]);
  assert.doesNotMatch(
    productionGraph(directory),
    /"@effective-analytics\/(workbench-|databricks-jobs)/,
  );
  const consumer = join(directory, "consumer.mjs");
  writeFileSync(
    consumer,
    'export * from "@effective-analytics/databricks-sql";\nexport { observeRead } from "@effective-analytics/databricks-sql/warehouse";\nexport { Config, ConfigProvider, Effect, Stream } from "effect";\n',
  );
  const exports = await import(pathToFileURL(consumer));
  const { Config, ConfigProvider, Effect, Stream } = exports;
  assert.equal("makeCompiler" in exports.DatabricksClient, false);
  const ipc = tableToIPC(
    tableFromArrays({ id: BigInt64Array.of(9007199254740993n) }),
    "stream",
  );
  const submissions = [];
  const requestId = crypto.randomUUID();
  const fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === "https://storage.example/0") return new Response(ipc);
    assert.equal(
      request.url,
      "https://workspace.example/api/2.0/sql/statements",
    );
    const { format, disposition, statement, query_tags } = await request.json();
    assert.equal(statement, "SELECT :p1 AS id");
    assert.deepEqual(query_tags, [{ key: "ea_request_id", value: requestId }]);
    submissions.push([format, disposition]);
    const inline = format === "JSON_ARRAY";
    return Response.json({
      statement_id: "packed-statement",
      status: { state: "SUCCEEDED" },
      manifest: {
        format,
        total_chunk_count: 1,
        schema: { columns: [{ name: "id", type_name: "LONG" }] },
      },
      result: inline
        ? { data_array: [["9007199254740993"]] }
        : {
            external_links: [
              { chunk_index: 0, external_link: "https://storage.example/0" },
            ],
          },
    });
  };
  const { table, rows, streamed, page } = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* exports.DatabricksClient.DatabricksClient;
      const statement = sql`SELECT ${9007199254740993n} AS id`;
      return {
        rows: yield* statement,
        streamed: yield* Stream.runCollect(sql.jsonStream(statement)),
        page: yield* exports.ResultPage.mapRowsEffect(
          sql.jsonPage(statement, { rowLimit: 1 }),
          ({ id }) => Effect.succeed(BigInt(id)),
        ),
        table: yield* sql.arrow(statement),
      };
    }).pipe(
      (read) => exports.observeRead(read, { report: "packed", requestId }),
      Effect.provide(
        exports.DatabricksClient.layerConfig(
          Config.all({
            host: Config.String("DATABRICKS_HOST"),
            warehouseId: Config.String("DATABRICKS_WAREHOUSE_ID"),
            accessToken: Config.Redacted("DATABRICKS_TOKEN").pipe(
              Config.map(Effect.succeed),
            ),
            fetch: Config.succeed(fetch),
          }),
        ),
      ),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            DATABRICKS_HOST: "https://workspace.example",
            DATABRICKS_WAREHOUSE_ID: "warehouse",
            DATABRICKS_TOKEN: "test-token",
          }),
        ),
      ),
    ),
  );
  assert.deepEqual(submissions, [
    ["JSON_ARRAY", "INLINE"],
    ["JSON_ARRAY", "INLINE"],
    ["JSON_ARRAY", "INLINE"],
    ["ARROW_STREAM", "EXTERNAL_LINKS"],
  ]);
  assert.deepEqual(rows, [{ id: "9007199254740993" }]);
  assert.deepEqual(streamed, rows);
  assert.deepEqual(page, {
    rows: [9007199254740993n],
    next: null,
    truncated: false,
  });
  assert.equal(table.getChild("id").get(0), 9007199254740993n);
  console.log(
    "Packed Databricks SQL adapter imported and executed Arrow and inline JSON queries",
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
