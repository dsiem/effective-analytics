import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { Effect, Schema } from "effect";
import * as Statement from "effect/sql/Statement";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { dataset } from "@dsiem/workbench-core";
import { bindJob } from "@dsiem/workbench-core/jobs";
import * as SavedViewStore from "@dsiem/workbench-core/saved-views";
import * as RecordComments from "@dsiem/workbench-core/record-comments";
import * as RecordPreview from "@dsiem/workbench-core/record-preview";
import { h3Cells } from "@dsiem/workbench-core/spark";
import { metricGrid, recordTable } from "@dsiem/workbench-ui";
import { field, filterPanel } from "@dsiem/workbench-ui/filters";
import * as RecordExplorer from "@dsiem/workbench-ui/record-explorer";
import * as SavedViews from "@dsiem/workbench-ui/saved-views";
import * as QueryPage from "@dsiem/workbench-ui/query-page";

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
    Changed: { category: Schema.String },
    Applied: {},
  });
  const Summary = Html.component({
    name: "InventorySummary",
    model: Stock,
    message: Message,
  }).make({
    init: () => row,
    update: {
      Changed: ($, { category }) => $.evolve({ category }),
      Applied: ($) => $.model,
    },
    view: (h, model) =>
      h.main.children(
        metricGrid(h, model, [
          {
            label: "Remaining",
            value: ({ remaining }) => String(remaining),
            detail: "Units",
          },
        ]),
        recordTable(h, [model], { caption: "Stock", key, columns }),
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
      ),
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
  const views = SavedViews.makePanel({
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
      const summary = yield* HtmlPlay.make(Summary, {});
      yield* summary
        .expect(HtmlLocator.role("heading", { name: "Remaining" }))
        .toExist();
      yield* summary
        .expect(HtmlLocator.role("table", { name: "Stock" }))
        .toHaveText("StockCategorybulk");
      yield* summary
        .expect(HtmlLocator.role("status"))
        .toHaveText("Unapplied changes");
      const records = yield* HtmlPlay.make(explorer, {});
      yield* records.click("Inspect bulk");
      yield* records.expect(Locator.text("20")).toExist();
      const saved = yield* HtmlPlay.make(views, {});
      yield* saved
        .expect(Locator.text("No findings match this view."))
        .toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
  const css = await readFile(
    new URL(import.meta.resolve("@dsiem/workbench-ui/styles.css")),
    "utf8",
  );
  assert.doesNotMatch(css, /@(import|source|apply|custom-variant)\b/);
  assert.equal(typeof RecordExplorer.recordDetail, "function");
  assert.equal(typeof RecordExplorer.commentThread, "function");
  assert.equal(typeof RecordExplorer.makeWithComments, "function");
  assert.equal(typeof QueryPage.make, "function");
  assert.equal(typeof bindJob, "function");
  assert.equal(typeof SavedViewStore.make, "function");
  assert.equal(typeof RecordComments.make, "function");
  assert.equal(typeof RecordPreview.make, "function");
  assert.equal(typeof h3Cells, "function");
  process.stdout.write(JSON.stringify(row));
} finally {
  db.close();
}
