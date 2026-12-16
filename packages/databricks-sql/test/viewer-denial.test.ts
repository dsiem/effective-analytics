import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionDenied } from "@effective-analytics/databricks-workspace";
import { Effect, Redacted } from "effect";
import { DatabricksClient } from "../src/index.js";
import { isViewerDenial } from "../src/warehouse.js";
import {
  afterSubmission,
  httpFailure,
  statementFailure,
} from "../src/internal/protocol.js";

test("viewer denials include proxy, submission and statement failures", () => {
  assert.ok(isViewerDenial(permissionDenied("Missing delegation")));
  for (const status of [401, 403]) {
    assert.ok(isViewerDenial(httpFailure(status, "submit")));
  }
  for (const error_code of ["UNAUTHENTICATED", "PERMISSION_DENIED"]) {
    assert.ok(
      isViewerDenial(
        statementFailure({
          state: "FAILED",
          error: { error_code },
        }),
      ),
    );
  }
  assert.ok(
    isViewerDenial(statementFailure({ state: "FAILED", sql_state: "42501" })),
  );
});

for (const operation of ["poll", "metadata"]) {
  for (const status of [401, 403]) {
    test(`${operation} HTTP ${status} remains a viewer denial with a statement ID`, async () => {
      const statementId = crypto.randomUUID();
      const submit = "/api/2.0/sql/statements";
      const statement = `${submit}/${statementId}`;
      const denied =
        operation === "poll" ? statement : `${statement}/result/chunks/0`;
      const layer = DatabricksClient.layer({
        host: "https://workspace.example",
        warehouseId: "warehouse",
        accessToken: Effect.succeed(Redacted.make("viewer")),
        pollInterval: "1 millis",
        fetch: async (input, init) => {
          const path = new URL(new Request(input, init).url).pathname;
          if (path === denied) return new Response(null, { status });
          if (path === `${statement}/cancel`)
            return new Response(null, { status: 204 });
          assert.equal(path, submit);
          return Response.json({
            statement_id: statementId,
            status: { state: operation === "poll" ? "RUNNING" : "SUCCEEDED" },
            manifest: { format: "ARROW_STREAM", total_chunk_count: 1 },
          });
        },
      });
      const error = await Effect.runPromise(
        DatabricksClient.DatabricksClient.use((sql) =>
          sql.arrow(sql`SELECT 1`),
        ).pipe(Effect.flip, Effect.provide(layer)),
      );
      assert.equal(error.reason.operation, operation);
      assert.equal(
        error.reason._tag,
        status === 401 ? "AuthenticationError" : "AuthorizationError",
      );
      assert.deepEqual(error.reason.cause, { statementId });
      assert.ok(isViewerDenial(error));
    });
  }
}

test("app credentials, storage, outages and unrelated failures are distinct", () => {
  for (const status of [401, 403]) {
    for (const operation of ["authenticate", "download", "unrelated"]) {
      assert.equal(isViewerDenial(httpFailure(status, operation)), false);
    }
  }
  for (const status of [429, 503, 504]) {
    assert.equal(
      isViewerDenial(afterSubmission(httpFailure(status, "submit"))),
      false,
    );
  }
  assert.equal(
    isViewerDenial(statementFailure({ state: "FAILED", sql_state: "42000" })),
    false,
  );
  assert.equal(isViewerDenial(new Error("PERMISSION_DENIED")), false);
  assert.equal(isViewerDenial(null), false);
});
