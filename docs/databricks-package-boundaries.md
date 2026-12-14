# Where should Lakebase live?

Proposal for [PR #168](https://github.com/dsiem/effective-analytics/pull/168)
at `94987381`. The imports below describe a proposed API.

**Retire the name `lakehouse`. Keep the independent SQL and Genie clients.
Put app and viewer integration in `@effective-analytics/databricks-apps`,
with separate entry points for each service.** Isolate the Lakebase Data API
from the warehouse, Genie and PostgreSQL pool at import time. Keep it in the
Apps distribution for now. Split the distribution when a consumer needs to
install Lakebase independently.

## What the names mean

A [lakehouse](https://docs.databricks.com/aws/en/lakehouse/) is an architectural
pattern combining aspects of a data lake and a data warehouse. The term is
general. [This package](../packages/lakehouse/src/index.ts) is Databricks-specific.

| What the caller wants         | What actually happens today                                                                                                                                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Execute a warehouse statement | [`databricks-sql`](../packages/databricks-sql/src/DatabricksClient.ts) takes credentials, runs the [Statement Execution API](https://docs.databricks.com/aws/en/dev-tools/sql-execution-tutorial) and returns JSON or Arrow results.                             |
| Run that statement as Alice   | [`lakehouse({ host, warehouseId })`](../packages/lakehouse/src/warehouse.ts) combines `workspace(host)` and `warehouse(options)`. Its `asUser(headers)` supplies the same SQL client with Alice's identity. `asApp` selects the app principal.                   |
| Save Alice's filter           | [Taxi](../apps/taxi-workbench/server/src/collaboration.ts) calls a function through the [Lakebase Postgres](https://docs.databricks.com/aws/en/oltp/projects) Data API with Alice's forwarded token. PostgreSQL enforces ownership. No warehouse statement runs. |
| Install that function         | [Taxi's setup script](../apps/taxi-workbench/scripts/lakebase.ts) uses an app-only PostgreSQL pool. [The installer](../packages/lakehouse/src/collaboration-setup.ts) accepts a SQL client and installs functions and policies transactionally.                  |

[PR #150](https://github.com/dsiem/effective-analytics/commit/87df1fdfa6e0ea0b4b892b8473e76ccfec309284)
extracted Taxi's workspace, SQL, Genie, Jobs and Lakebase integrations together.
The common concern was [app and user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth).
The pool already needed a workspace to discover an endpoint and refresh credentials.
PR #168 added a second path. The [Data API](../packages/lakehouse/src/data-api.ts)
binds typed methods once and reads the viewer from each HTTP request. It can
operate without a `Workspace` service, a warehouse ID or a pool.

## The dependency worth fixing first

Importing just `@effective-analytics/lakehouse/lakebase/data-api` loads both
client implementations. Two shared files explain why.

- [`credentials.ts`](../packages/lakehouse/src/credentials.ts) exports the CLI
  token helper alongside app OAuth. App OAuth imports the SQL package root,
  which loads Arrow.
- [`transport.ts`](../packages/lakehouse/src/transport.ts) serves JSON and
  event streams. Its stream cleanup helper comes from the Genie package root.
  Lakebase RPCs only use JSON.

Each row counts unique module URLs loaded by a single import in a fresh
Node 22.23.5 process. These counts do not measure bundle size or latency.

| Data API import                                                  | SQL | Genie | Arrow | `@effect/sql-pg` |
| ---------------------------------------------------------------- | --: | ----: | ----: | ---------------: |
| PR #168                                                          |   9 |     9 |   146 |                0 |
| Import the two helpers directly instead of through package roots |   3 |     1 |     0 |                0 |
| Isolate viewer parsing, CLI credentials and JSON requests        |   0 |     0 |     0 |                0 |

The last two rows are in-memory experiments on compiled modules. The last
one excluded app OAuth, workspace construction and event streaming from the
Data API path. With all four dependencies blocked, one bound method sent the
right token for two concurrent viewers and denied a missing token before fetch.
This exercised a simulated endpoint. The [manifest](../packages/lakehouse/package.json)
still requires SQL, Genie and workbench-core. Only the PostgreSQL driver is an
optional peer among those four measured dependencies.

<details>
<summary>Reproduce the first row from the repository root</summary>

```sh
pnpm --filter @effective-analytics/lakehouse... run build
cd packages/lakehouse
node --input-type=module <<'JS'
import { registerHooks } from "node:module";
const urls = new Set();
registerHooks({
  load(url, context, next) {
    urls.add(url);
    return next(url, context);
  },
});
await import("@effective-analytics/lakehouse/lakebase/data-api");
for (const part of [
  "/databricks-sql/dist/",
  "/databricks-genie/dist/",
  "/node_modules/apache-arrow/",
  "/node_modules/@effect/sql-pg/",
]) {
  console.log(part, [...urls].filter((url) => url.includes(part)).length);
}
JS
```

</details>

## Three ways to package it

| Option                                                              | Benefit                                                                                                                           | Cost or limitation                                                                                                                                |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Apps package with service entry points**                       | A single implementation of viewer checks, CLI credentials and request handling. Apps can import each service separately.          | SQL and Genie still install with Apps. Requires internal module separation to avoid loading them for Data API calls.                              |
| **B. Sibling `databricks-lakebase` and `databricks-apps` packages** | A Lakebase-only app can omit SQL, Genie and Arrow if the shared dependency is small. A warehouse-only app can omit Lakebase code. | A direct Lakebase → Apps dependency retains the current install graph. Shared identity and HTTP code must move below both first.                  |
| **C. One `databricks` package with service subpaths**               | One dependency and a common import prefix.                                                                                        | A standalone SQL or Genie consumer takes the other integrations or has to manage optional peers. The existing clients already work independently. |

Choose **A** for the current callers. [Coffee Shop](../apps/coffee-shop/src/report.ts)
uses the warehouse adapter. Starter uses it too, and its [hosted workflow](../apps/starter/src/workflow/hosted.ts)
adds Data API calls. Taxi uses both Lakebase paths alongside SQL, Jobs and Genie.
None of these applications installs Lakebase alone. A rename by itself would
leave the measured coupling intact.

Choose **B** if the requirement becomes a minimal installation. Put shared
workspace identity, CLI authentication and HTTP in `databricks-workspace`.
Keep SQL-specific OAuth error conversion and Genie stream handling out of
its base imports. Extract the underlying OAuth and stream helpers so the
shared package has no dependency on either client. Both Apps and Lakebase
can then depend on Workspace. Keep workbench-specific collaboration and its
installer in Apps, above the Lakebase client. Prove the split by installing
and calling `databricks-lakebase/data-api` in a clean project without Apps,
SQL, Genie, Arrow or the PostgreSQL driver.

## Proposed imports for A

All names use the `@effective-analytics/` scope. The Apps root should expose
identity and common request utilities only. Re-exporting the service adapters
there would eagerly load their dependencies again.

| Entry point                                                         | Owner and public surface                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `databricks-sql`                                                    | Keep statement execution, credentials, cancellation, paging and result decoding. [`query/databricks`](../packages/query/src/databricks.ts) keeps adapting a supplied client through an optional peer.                    |
| `databricks-genie`                                                  | Keep chat, agent, downloads and the existing report assistant.                                                                                                                                                           |
| `databricks-apps`                                                   | `Workspace`, `workspace`, principal and proxy types, admission, timeouts and workspace errors.                                                                                                                           |
| `databricks-apps/warehouse`                                         | Rename `lakehouse` to `warehouseSession`. Keep `warehouse` for an existing workspace, plus `makeQueries` and `observeRead`.                                                                                              |
| `databricks-apps/genie` and `/jobs`                                 | Bind clients to the current workspace. Move the Databricks Jobs REST paths and decoding in [`workbench-core/jobs`](../packages/workbench-core/src/jobs.ts) here. Keep reusable run contracts and report readers in core. |
| `databricks-apps/lakebase/data-api`                                 | `DataApi.layer` and `DataApi.rpc` for viewer calls. Only explicit local development selects CLI credentials.                                                                                                             |
| `databricks-apps/lakebase/postgres`                                 | `Lakebase.layer` for the app pool and credential refresh. Only this entry point imports `@effect/sql-pg`.                                                                                                                |
| `databricks-apps/lakebase/collaboration` and `/collaboration-setup` | Comments, saved filters and their database installer. Keep [schemas](../packages/workbench-core/src/contracts.ts) and [HTTP helpers](../packages/workbench-core/src/collaboration-http.ts) in workbench-core.            |

## Migration checks

1. Split internal modules under the existing exports. Share one implementation
   of forwarded-user validation. Add a built Data API import test that rejects
   all four dependencies above, then runs the concurrent-viewer and missing-token
   cases. Keep the app pool's viewer rejection and SQL page ownership tests.
2. Move the package, exports and consumers together. Update manifests, lockfile,
   docs, [Coffee Shop staging](../apps/coffee-shop/stage.mjs),
   [Starter generation](../apps/starter/tools/create.ts) and
   [packed fixtures](../test/built/workbench-packages.test.mjs). Audit Effect
   service keys for `Workspace`, `Database` and `Lakebase`. If published users
   need a transition, forward old imports to the same services for one release.
   Taxi's [`lakehouse` resource](../apps/taxi-workbench/resources/app.yml) is
   a deployment binding and can stay unchanged.
3. Move Jobs protocol code separately. Run `pnpm run check` and verify the
   generated Starter with and without its workflow, staged Coffee Shop, and
   Taxi's two-viewer writebacks. No database migration follows from a package
   rename.

## Arena synthesis

All three candidates kept SQL and Genie independent and retired `lakehouse`.
The judge preferred candidate 1 for its accurate history and clear factory
name. This proposal uses candidate 2's explicit service entry points because
they let consumers choose which modules load. The [contracts](../packages/workbench-core/src/contracts.ts)
and [HTTP helpers](../packages/workbench-core/src/collaboration-http.ts) it
keeps in core are present on this branch. Candidate 1 supplied
`warehouseSession` and the conditional migration for published callers.
Candidate 3 supplied the plural Apps name and the separate Lakebase option.
Its direct dependency on Apps would still install both clients, so option B
also separates their shared dependencies.

All three runners finished. The judge used a different model from the runners.
The parent model's family could not be verified. The four-package build and
all 19 existing lakehouse tests passed at `94987381`. The import experiments
tested feasibility only. The package changes remain proposed.
