# From a table to a working app

Start from an Effective Analytics checkout with Node 22.23.5 and pnpm 11.29.0.
Run `pnpm install --frozen-lockfile` once. Creation builds the libraries. Inspection runs directly from source.
Choose a new folder with a lowercase name, using hyphens between words.

## Try a dashboard locally

```sh
pnpm ea create ../studio-orders
cd ../studio-orders
pnpm install
pnpm dev
```

Open the URL Vite prints (usually http://127.0.0.1:3080). Select **Cove** to see its 36
dispatches, then open **Table**. Reload `/rows?group=Cove` or use Back
to revisit the chart. Open **Groups** to sort all collections, then follow
**View Dune** to its 24 dispatches. Choose **All rows** to restore the 84-row preview.
See the [interaction examples](../apps/starter/README.md#connect-charts-filters-and-links)
for coordinating charts and server filters. Choose a non-sensitive group
key before sharing links or deploying. Change the
title in `src/report.ts`. Vite serves the page and Node watches the server.

The starter shares its light and dark theme with the taxi app. To change
the brand color, edit `--wb-accent` at the top of `src/style.css`.
See [Customize the theme](../apps/starter/README.md#customize-the-theme).

The generated folder is independent. It contains editable TypeScript, tests,
a project skill, a deployment script and local package archives. Commit
`vendor/` and the lockfile with the project. Generating another app from a
newer checkout leaves existing apps alone.

Use `pnpm ea create --help` for options, `pnpm ea create --wizard` for the
Effect CLI prompt, or `pnpm ea --completions zsh` for shell completion.

## Build a review workflow

Use `pnpm ea create ../approvals --workflow` and the same install and dev
commands above. Select a group, open **New request**, submit a request and
choose **Reviews**. Approve it, reload and follow the link back to its rows.
The [writeback walkthrough](../apps/starter/README.md#forms-and-writebacks)
covers form validation, retries, conflicts and the path to a shared store.
Use SQLite locally or [enable hosted reviews](../apps/starter/README.md#host-reviews-in-lakebase) with a table and the Lakebase Data API. The default scaffold is read-only.

## Use your own columns

From the checkout, inspect a table with your workspace URL and warehouse ID
in `DATABRICKS_HOST` and `DATABRICKS_WAREHOUSE_ID`. Sign in with the Databricks
CLI and set `DATABRICKS_CONFIG_PROFILE` to a matching profile. A server-side
`DATABRICKS_TOKEN`, when set, takes precedence.

```sh
pnpm ea inspect main.sales.orders --columns region,units
pnpm ea create ../orders --table main.sales.orders --columns region,units
```

Each command runs one parameterized `DESCRIBE TABLE EXTENDED … AS JSON`.
This can start the warehouse. It reads schema metadata only. The CLI prints
or writes selected column names and types. The generated server also stores
the three-part table name. Review those names before sharing your project.

For a **credential-free rehearsal**, add
`--schema apps/starter/test/orders.json` to either command. The fixture
contains the same JSON shape as the warehouse metadata, including nullable
columns. The file supplies only the schema. The name passed to the command
still determines which table a deployed app reads.

For a hand-written offline file, include nullability and string collation.

```json
{
  "columns": [
    {
      "name": "region",
      "nullable": false,
      "type": { "name": "string", "collation": "UTF8_BINARY" }
    },
    { "name": "units", "nullable": true, "type": { "name": "int" } }
  ]
}
```

Omit `--columns` to include every column. Unsupported columns stop generation.
Choose a subset or expose an explicit cast in a view. The supported types are
INT, BIGINT, BOOLEAN, DOUBLE, DATE, TIMESTAMP_NTZ, DECIMAL(p,s) and STRING
with UTF8_BINARY collation. Decimal reads preserve precision (1–38) and scale
(0–precision) in the Spark catalog check. Values arrive as decimal strings. The generator preserves nullability and leaves
keys and business measures to you. Use plain three-part table names and
comma-separated column names.

### Add a lookup table

Use `--relation` with `inspect` to give the second declaration its own
TypeScript name and query identity. Repeat that flag for drift checks.

```sh
pnpm ea inspect main.sales.regions --relation Regions --out ../orders/src/regions.ts
pnpm ea inspect main.sales.regions --relation Regions --check ../orders/src/regions.ts
```

The [runnable join and paging example](../apps/starter/test/drilldown.test.ts)
is included in every generated project.

### Check for changes

```sh
pnpm ea inspect main.sales.orders --columns region,units --check ../orders/src/fields.ts
```

This compares the generated TypeScript byte for byte, including column order
and formatting. A difference returns a nonzero exit code. Use `--out new.ts`
to write a separate file for review. Existing files are never overwritten.
The query planner also checks the actual table before running a live read.

## Extend the report

Follow [the starter source](../apps/starter/src/). One logical query in
`report.ts` defines the HTTP contract. In `read.ts`, `Provider.bind` supplies
either synthetic values or a physical table. The chart and interactive table
use the same bounded preview. For totals over the entire dataset, aggregate
in the query before limiting the result. See the [query guide](../packages/query/README.md#run-a-read-with-or-without-http).

For example, to show the largest studio dispatches first, insert
`Q.orderBy(row => [Q.desc(row.Pieces)]),` before `Q.take` in the preview pipe.
Edit `src/chart.ts` to change the measure. Run `pnpm check` inside the generated app.

[Chart a derived measure](../apps/starter/README.md#plot-a-measure) ·
[Filter on the server and compute totals](../apps/starter/README.md#whole-table-totals-and-server-filters)

### Show progress for slow queries

The starter shows **Cancel** after 400 ms and elapsed time after five seconds.
It also reports warehouse startup and suggests narrowing slow queries after 30 seconds. If you add more reads,
[give each one a message and a delay](../apps/starter/README.md#name-each-query-and-set-its-slow-threshold).
In this [example with three queries](../.github/assets/starter-query-progress.png),
the viewer can cancel the totals and keep loading the other two results.

## Deploy when ready

`pnpm dev` always uses synthetic data. Run `pnpm run stage` in the generated
project to prepare a deployment directory. For a table-backed application,
attach the warehouse and enable viewer authorization before deploying.
[Deployment steps](../apps/starter/README.md#deploy-the-generated-project) ·
[How identity scopes work](../packages/databricks-workspace/README.md)

## Work with an agent

The [project skill](../.agents/skills/effective-analytics/SKILL.md) lives in
both the checkout and each new project. Try this in an agent that supports
repository skills.

> Use the effective-analytics skill to create a dashboard in ../orders for
> main.sales.orders. Start with the offline schema at apps/starter/test/orders.json.
> Show region and units, sort by units and verify the chart filters the table.
> Leave deployment for later.
