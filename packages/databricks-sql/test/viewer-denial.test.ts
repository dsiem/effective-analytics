import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionDenied } from "@effective-analytics/databricks-workspace";
import { isViewerDenial } from "../src/warehouse.js";
import {
  afterSubmission,
  httpFailure,
  statementFailure,
} from "../src/internal/protocol.js";

test("viewer denials include proxy, statement, poll and result access", () => {
  assert.ok(isViewerDenial(permissionDenied("Missing delegation")));
  for (const status of [401, 403]) {
    assert.ok(isViewerDenial(httpFailure(status, "submit")));
    for (const operation of ["poll", "metadata"]) {
      assert.ok(
        isViewerDenial(afterSubmission(httpFailure(status, operation))),
      );
    }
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
