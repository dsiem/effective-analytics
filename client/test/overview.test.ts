import assert from "node:assert/strict";
import { test } from "node:test";
import { AsyncData } from "foldkit";
import { Message as OverviewMessage } from "../src/features/overview/messages";
import * as Overview from "../src/features/overview/model";
import {
  reloadOverview,
  updateOverview,
} from "../src/features/overview/update";
import { fail } from "../src/lib/command-result";

test("overview accepts only the active response and requests selection invalidation", () => {
  const model = reloadOverview(Overview.init()).model;
  const stale = updateOverview(
    model,
    OverviewMessage.LoadedOverview({
      generation: model.loadGeneration - 1,
      result: fail("old failure"),
    }),
  );
  assert.equal(stale.model, model);
  assert.equal(stale.outMessage, undefined);
  const current = updateOverview(
    model,
    OverviewMessage.LoadedOverview({
      generation: model.loadGeneration,
      result: fail("Warehouse unavailable"),
    }),
  );
  assert.deepEqual(
    current.model.overview,
    AsyncData.fail("Warehouse unavailable"),
  );
  assert.deepEqual(current.outMessage, { _tag: "SelectionInvalidated" });
});
