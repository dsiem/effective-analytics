import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { Effect, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import * as Statement from "effect/sql/Statement";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { dataset } from "@effective-analytics/workbench-core";
import { bindJob } from "@effective-analytics/databricks-workspace/jobs";
import { DataApi } from "@effective-analytics/databricks-lakebase";
import {
  savedFilters,
  recordComments,
} from "@effective-analytics/workbench-collaboration";
import { installCollaboration } from "@effective-analytics/workbench-collaboration/setup";
import * as RecordPreview from "@effective-analytics/workbench-core/record-preview";
import { h3Cells } from "@effective-analytics/workbench-core/spark";
import * as Layout from "@effective-analytics/workbench-ui/frame-layout";
import * as Theme from "@effective-analytics/workbench-ui/frame-theme";
import { workspaceFrame } from "@effective-analytics/workbench-ui/workspace-frame";
import { field } from "@effective-analytics/ui-controls";
import { filterPanel } from "@effective-analytics/workbench-ui/filters";
import * as RecordExplorer from "@effective-analytics/workbench-ui/record-explorer";
import * as SavedFilters from "@effective-analytics/workbench-ui/saved-filters";
import * as QueryPage from "@effective-analytics/workbench-ui/query-page";

const sql = Statement.make(
  Effect.die("SQLite executes the compiled statement"),
  Statement.makeCompilerSqlite(),
  [],
  undefined,
);
const stock = dataset(sql, {
  table: sql("stock"),
  predicates: ({ category }) => [sql`category = ${category}`],
});
const [query, bindings] = stock
  .aggregate({
    filters: { category: "bulk" },
    dimensions: { category: sql("category") },
    measures: { remaining: sql`sum(units)` },
  })
  .compile();
const db = new DatabaseSync(":memory:");
try {
  db.exec(
    "CREATE TABLE stock(category TEXT, units INT); INSERT INTO stock VALUES ('bulk', 12), ('bulk', 8), ('boxed', 99)",
  );
  const row = db.prepare(query).get(...bindings);
  const Stock = Schema.Struct({
    category: Schema.String,
    remaining: Schema.Int,
  });
  const columns = [{ header: "Category", cell: (row) => row.category }];
  const key = (row) => row.category;
  const Message = UiSchema.TaggedEnum({
    Layout: { message: Layout.Message },
    Theme: { message: Theme.Message },
    Changed: { category: Schema.String },
    Applied: {},
  });
  const Filters = Html.component({
    name: "WorkspaceFilters",
    model: Schema.Struct({
      layout: Layout.Model,
      theme: Theme.Model,
      category: Schema.String,
    }),
    message: Message,
  }).make({
    init: () => ({
      layout: Layout.init(),
      theme: Theme.init(),
      category: row.category,
    }),
    update: {
      Layout: ($, { message }) =>
        $.evolve({ layout: Layout.update($.model.layout, message).model }),
      Theme: ($, { message }) =>
        $.evolve({ theme: Theme.update($.model.theme, message).model }),
      Changed: ($, { category }) => $.evolve({ category }),
      Applied: ($) => $.model,
    },
    view: (h, model) =>
      workspaceFrame(h, {
        layout: model.layout,
        theme: model.theme,
        onLayout: (message) => Message.Layout({ message }),
        onTheme: (message) => Message.Theme({ message }),
        brand: { name: "Reports", description: "", href: "/", icon: "route" },
        current: "Stock",
        links: [],
        content: [
          filterPanel(h, {
            label: "Stock filters",
            fields: [
              field(h, {
                id: "category",
                label: "Category",
                value: model.category,
                onInput: (category) => Message.Changed({ category }),
              }),
            ],
            hasChanges: true,
            onApply: Message.Applied(),
          }),
        ],
      }),
  });
  const explorer = RecordExplorer.make({
    name: "InventoryRecords",
    row: Stock,
    detail: Stock,
    sorts: ["category"],
    key,
    columns,
    caption: "Stock on hand",
    inspector: (h, item) => [h.p(String(item.remaining))],
    load: () => Effect.succeed([row]),
    inspect: (item) => Effect.succeed(item),
  });
  const savedFiltersPanel = SavedFilters.makePanel({
    name: "Inventory",
    filters: Schema.String,
    newFilters: Effect.succeed("bulk"),
    list: () => Effect.succeed({ rows: [], nextCursor: null }),
    save: () => Effect.die("Unexpected write"),
    pin: () => Effect.die("Unexpected pin"),
    remove: () => Effect.die("Unexpected delete"),
    describe: (category) => category,
    href: (category) => "/stock?category=" + encodeURIComponent(category),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const filters = yield* HtmlPlay.make(Filters, {});
      yield* filters.click(
        HtmlLocator.role("button", { name: "Collapse sidebar" }),
      );
      yield* filters
        .expect(HtmlLocator.role("button", { name: "Expand sidebar" }))
        .toExist();
      yield* filters
        .expect(HtmlLocator.role("status"))
        .toHaveText("Unapplied changes");
      const records = yield* HtmlPlay.make(explorer, {});
      yield* records.click("Inspect bulk");
      yield* records.expect(Locator.text("20")).toExist();
      const saved = yield* HtmlPlay.make(savedFiltersPanel, {});
      yield* saved.expect(Locator.text("No saved filters found.")).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
  const css = await readFile(
    new URL(
      import.meta.resolve("@effective-analytics/workbench-ui/styles.css"),
    ),
    "utf8",
  );
  assert.doesNotMatch(css, /@(import|source|apply|custom-variant)\b/);
  assert.equal(typeof RecordExplorer.recordDetail, "function");
  assert.equal(typeof RecordExplorer.commentThread, "function");
  assert.equal(typeof RecordExplorer.makeWithComments, "function");
  assert.equal(typeof QueryPage.make, "function");
  assert.equal(typeof bindJob, "function");
  assert.equal(typeof installCollaboration, "function");
  const { comments, filters } = await Effect.runPromise(
    Effect.all({
      comments: recordComments(Stock, key),
      filters: savedFilters(Schema.Struct({ category: Schema.String })),
    }).pipe(
      Effect.provide(
        DataApi.layer(
          "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres",
        ),
      ),
    ),
  );
  const anonymous = HttpServerRequest.fromWeb(
    new Request("https://app.example"),
  );
  for (const read of [
    comments.list({ recordId: key(row) }),
    filters.list({}),
  ]) {
    const error = await Effect.runPromise(
      read.pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, anonymous),
        Effect.flip,
      ),
    );
    assert.equal(error._tag, "PermissionDenied");
  }
  assert.equal(typeof RecordPreview.make, "function");
  assert.equal(typeof h3Cells, "function");
  process.stdout.write(JSON.stringify(row));
} finally {
  db.close();
}
