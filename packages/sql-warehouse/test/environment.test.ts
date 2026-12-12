import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigProvider, Effect } from "effect";
import { DatabricksClient } from "../src/index.js";

const env = {
  DATABRICKS_HOST: "example.invalid",
  DATABRICKS_WAREHOUSE_ID: "warehouse",
};
const provide = (env: Record<string, string>) =>
  Effect.provideService(
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({ env }),
  );

test("server credentials are lazy and a managed app ignores a local token", async () => {
  for (const app of [false, true]) {
    const calls: string[] = [];
    const client = DatabricksClient.fromEnv({
      fetch: async (input, init) => {
        const request = new Request(input, init);
        calls.push(request.url);
        if (request.url.endsWith("/token"))
          return Response.json({
            access_token: "managed",
            token_type: "Bearer",
            expires_in: 3600,
          });
        assert.equal(
          request.headers.get("authorization"),
          app ? "Bearer managed" : "Bearer local",
        );
        return Response.json({
          statement_id: "1",
          status: { state: "SUCCEEDED" },
          manifest: {
            format: "JSON_ARRAY",
            total_chunk_count: 0,
            total_row_count: 0,
            schema: { columns: [] },
          },
        });
      },
    }).pipe(
      provide({
        ...env,
        DATABRICKS_TOKEN: "local",
        DATABRICKS_CLIENT_ID: "id",
        DATABRICKS_CLIENT_SECRET: "secret",
        ...(app ? { DATABRICKS_APP_NAME: "app" } : {}),
      }),
    );
    const sql = await Effect.runPromise(client);
    assert.equal(calls.length, 0);
    await Effect.runPromise(sql`SELECT 1`);
    await Effect.runPromise(sql`SELECT 1`);
    const url = "https://example.invalid/api/2.0/sql/statements";
    assert.deepEqual(
      calls,
      app ? ["https://example.invalid/oidc/v1/token", url, url] : [url, url],
    );
  }
});

test("incomplete credentials and insecure workspace origins fail before network access", async () => {
  for (const settings of [
    { ...env, DATABRICKS_CLIENT_ID: "id" },
    { ...env, DATABRICKS_APP_NAME: "app", DATABRICKS_TOKEN: "private-token" },
    {
      ...env,
      DATABRICKS_HOST: "http://example.invalid",
      DATABRICKS_TOKEN: "private-token",
    },
    { ...env, DATABRICKS_TOKEN: " " },
  ]) {
    const error = await Effect.runPromise(
      DatabricksClient.fromEnv().pipe(provide(settings), Effect.flip),
    );
    assert.doesNotMatch(String(error) + JSON.stringify(error), /private-token/);
  }
});
