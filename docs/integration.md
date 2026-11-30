# Effect and Effect UI patterns for Databricks Apps

Use **Trip overview** as the example for a query and **Analysis runs** as the
example for work that continues after an HTTP request ends. Both use the same
Effect HTTP contract to connect the server to Effect UI.

## How the workbench fits together

The taxi browser and server import their feature schemas from `packages/taxi-contracts/src/`.
Independent applications can compose the query, report, Jobs and persistence packages.
[Analytics package](../packages/workbench-core/README.md) · [Workbench UI package](../packages/workbench-ui/README.md)

`AppApi` describes the HTTP operations, and the server supplies their handlers
with Effect services at startup. [HTTP contract](../packages/taxi-contracts/src/api.ts) ·
[Server layers](../server/src/main.ts)

- **Filters** select the records included in an exploration. **Trip explorer**
  and **Trip map** share pickup dates and ZIP, and saved views use the same
  filter comparison.
  [Filter schema](../packages/taxi-contracts/src/filters.ts)
- **A cursor page** contains rows and an optional continuation cursor. Saved
  views and trip comments fetch one extra row to tell whether another page
  exists, and build the cursor from the last returned row.
  [Page schema and construction](../packages/taxi-contracts/src/cursor-page.ts)
- **A route component** owns its model, messages, subscriptions and commands. It receives the active scope through props and sends a question to the conversation provider when the user asks Genie about a chart. [Overview component](../client/src/features/overview/page.ts) · [Workspace](../client/src/app/component.ts)
- **A Genie answer** contains ordered attachments and an optional warning.
  Chat and Agent both return this shape. The server turns it into the text and
  query tables the workbench displays. [Answer type](../packages/genie-client/src/answer.ts) · [Genie service](../server/src/genie/service.ts)

`GET /api/trips` returns a JSON page with `rows`, `nextCursor`, and
`hasMoreMatches`. Each row carries a trip summary with numeric distance, fare,
and duration. The server validates Databricks chunks and converts the rows
before sending them to the browser.

When `nextCursor` is present, pass it to `GET /api/trips/pages/:cursor` to read
the next page. Continue until `nextCursor` is `null`. The browser can render
each page as it arrives. Responses use gzip when the client accepts it and the
body is at least 1 KiB. [Trip page schema](../packages/taxi-contracts/src/trips.ts)

The optional positive integer `limit` defaults to 10,000. For example,
`/api/trips?limit=500` requests at most 500 rows in the selected sort order.
`hasMoreMatches` reports whether more trips matched beyond that limit.
`nextCursor` points to rows within the requested limit.

The server can reuse encoded pages for the two most recent previews with
limits up to 10,000 for 60 seconds. Continuation cursors are temporary and
specific to the app process that issued them. If a cursor expires, restart
the preview at `/api/trips`.

Larger limits are allowed up to 2,147,483,646. Databricks aborts the statement
if the entire inline result exceeds 25 MiB, even when it spans multiple pages.
Request fewer rows or narrow the filters to retry. [Databricks Statement Execution API](https://docs.databricks.com/api/statement-execution/v1/execute-statement)

Open a row to load the full record through `/api/trip-details`. Comments
from a listed row can use its summary while details load.
[Trip ordering and limit](../server/src/taxi/trips.ts) ·
[Trip records view](../client/src/features/trips/view.ts)

## Build a second data app

Start with the data the page already has. A report can pass the same array of
stock records to a chart and a table. A `TableColumn<Stock>` pairs a heading
with the function that renders a stock record. Pass the columns to
`recordTable` for a summary or to `RecordExplorer.make` to inspect a row.
The shared renderer owns table captions, column headings and row identity.
The explorer adds record selection and discussion.

| Concern                   | Shared implementation                                                        | The application supplies                                              |
| ------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Metrics and charts        | `metricGrid`, `seriesChart`                                                  | Measures, units, labels and links                                     |
| Filters                   | `filterPanel`, `field`                                                       | Typed draft, fields, validation and apply message                     |
| Record list and inspector | Loading, selection, stale responses, comment drafts and retries              | Row and detail schemas, record identity, data access and presentation |
| Saved views               | Search, paging, versioned writes and draft recovery                          | Filter schema, persistence, picker layout and navigation              |
| Report assistant          | `Assistant.make` manages a scoped question, pending turn and follow-up token | How the scope becomes evidence, how to ask, and setup instructions    |

The taxi picker has a shortcut mode, pinned and recent views, and keyboard
focus rules. The trip table can show the first warehouse page while later
pages arrive. The package and the app share the state transitions these
surfaces have in common. Each surface can render them using its own layout.
A configurable all-purpose page would force another app to account for
taxi dialogs, routes and shortcuts just to show a table.

The taxi Genie workspace also manages accepted operations, Stop, CSV downloads
and permission grants. Those behaviors belong to its conversation service and
workspace. A report that only needs a scoped question and answer can embed
the smaller assistant. See the package guide for working component signatures.
[Workbench UI usage](../packages/workbench-ui/README.md)

## Carry a query through one HTTP contract

1. Define the endpoint's input, response, and error schemas in `AppApi`. The
   `overview` endpoint takes `Filters` and returns `Overview`. `HttpApiBuilder`
   decodes the input and passes it to the handler, which calls `Analytics.overview`.
   [HTTP contract](../packages/taxi-contracts/src/api.ts) · [Server handlers](../server/src/routes.ts)
2. Bind user values as SQL parameters and quote table identifiers through the
   adapter. Ordinary warehouse queries return inline JSON. Overview uses
   `SqlSchema.findAll` to decode numeric text into numbers for the browser.
   The map requests Arrow explicitly for its query of up to 100,000 cell
   polygons. [Overview queries](../server/src/taxi/overview.ts) · [Map queries](../server/src/taxi/trip-map.ts) ·
   [Snapshot table and filters](../server/src/taxi/snapshot.ts) ·
   [Warehouse service](../server/src/warehouse.ts) · [SQL adapter](../packages/sql-warehouse/README.md)
3. Provide `ApiClient.layer` when mounting the browser host. The Overview component provides its own query implementation. Each set of applied filters identifies a cache entry. [Browser entry](../client/src/main.ts) · [Overview query](../client/src/features/overview/query.ts)
4. Read the query result in the page's view. Changing filters changes the query arguments. When the arguments change, Effect UI interrupts an obsolete fetch if no other consumer needs it. Unmounting releases the watcher. A fetch already in flight can still populate the cache. [Overview component](../client/src/features/overview/page.ts) · [Overview tests](../client/test/overview.test.ts)

The API groups endpoints by feature. The HTTP boundary maps service failures to
stable codes. Use those codes in a command when the next action depends on the
failure. Overview only needs a display message. The Genie submit
command uses the code and upstream status to distinguish rejection from
uncertain acceptance.
[Server error mapping](../server/src/api-boundary.ts) · [Genie commands](../client/src/features/genie/commands.ts)

## Submit, poll, and retrieve long-running work

1. **Submit.** The Analysis Runs command keeps its request ID when the user
   retries the same submission. The reusable job binding derives a Jobs idempotency token from
   the job ID, request ID, and parameters. Once Databricks accepts the run, the
   API returns `202` with its run ID. The page puts that ID in `/analysis?run=<id>`
   so a reload or shared link can reopen the run.
   [Analysis commands](../client/src/features/analysis-runs/commands.ts) ·
   [Taxi job binding](../server/src/analysis-runs.ts) · [Jobs lifecycle](../packages/workbench-core/src/jobs.ts)
2. **Poll.** The taxi app and the packaged run page use `RunLifecycle.make`. Its status and report queries use the run ID and a run-visit token as their key. The token stays stable across filter-only navigation and advances when entering a run again, which starts a fresh access check. Its `refetchInterval` function returns three seconds while a run is queued or running. A terminal state stops polling, and success enables the dependent report query. A permission denial hides previously displayed run details. [Queries](../client/src/features/analysis-runs/queries.ts) · [Page](../client/src/features/analysis-runs/page.ts)
3. **Retrieve.** The SQL job merges its report by `{{job.run_id}}`. Before
   reading the report, the API checks that the run belongs to the configured job
   and has succeeded. Fetch the report by run ID so the browser can retry that
   read independently of submission.
   [Job configuration](../resources/jobs.yml) · [Report SQL](../jobs/route-reliability.sql) ·
   [Taxi job binding](../server/src/analysis-runs.ts) · [Jobs lifecycle](../packages/workbench-core/src/jobs.ts)

The Genie composer offers Chat and Agent mode. Both use `GENIE_SPACE_ID`
and keep their follow-up conversations separate. Agent mode needs workspace
access to the Databricks Agent mode API.

Genie keeps polling across navigation. Save the mode, conversation ID, and
message or response ID so the tab can resume after a reload. Agent mode reads the
response ID from the initial SSE event and retrieves the final report through
the conversation items API. If a submission response is lost before the IDs
arrive, show the uncertain state and let the user check Genie before submitting
again. Capture the question's filters and context when the user sends it.
[Genie update](../client/src/features/genie/update.ts) ·
[Genie commands](../client/src/features/genie/commands.ts) · [Recovery tests](../client/test/browser/genie-recovery.spec.ts)

The taxi app requires Genie. The server fails startup if `DATABRICKS_HOST` or
`GENIE_SPACE_ID` is missing. Each Databricks request checks access to the space.
[Genie service](../server/src/genie/service.ts) · [Startup smoke test](../server/test/built/smoke.test.mjs)

In Databricks Apps, Genie binds each conversation to the authenticated viewer
from the Databricks proxy. The browser keeps the signed grant with the
conversation IDs. Follow-ups, polling, result retrieval, Stop, and CSV export
require that viewer's grant. The viewer-bound Genie service verifies grants before
calling Databricks. CSV downloads wait for transfer capacity before sending
headers and hold it until the body closes. The server selects the configured identity for Chat, Agent and CSV independently.
[Viewer authorization](../server/src/genie/access.ts) ·
[Forwarded Databricks headers](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/http-headers)

## Assign permissions to the identity that uses them

| Identity              | What it does in this app                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Setup identity        | Provisions the bundle resources, runs the seed and grant jobs, and initializes the Lakebase schema.                                   |
| Release identity      | Deploys the bundle and starts the app.                                                                                                |
| App service principal | Executes bindings configured for app authorization.                                                                                   |
| Analysis job `run_as` | Reads the snapshot and writes the report. The principal needs access to the SQL file, the warehouse, and the input and output tables. |
| Viewer                | Executes bindings configured for user authorization and supplies the attribution on comments and analysis runs.                       |

The bundle lists the app's workspace resource permissions and uses `value_from`
to supply resource IDs to the server. The grant job gives the app access to
the published taxi data and analysis results. Lakebase setup grants access to
the app's PostgreSQL tables.
[App resources](../resources/app.yml) · [Trip access grants](../jobs/grant-trip-access.sql) ·
[Lakebase schema setup](../server/src/lakebase-schema.ts)

For a production deployment, set `run_as.service_principal_name` on the job's
production resource definition. Use the execution principal's application ID
and grant it access to the job inputs and outputs. Databricks uses the job
creator by default. [Job definition](../resources/jobs.yml) ·
[Databricks Jobs permissions](https://docs.databricks.com/aws/en/jobs/privileges)

The server binds an identity to each connected primitive. For example, the
Analysis Runs result handler checks the job using `analysisJob` and reads its
SQL report using `analysisReport`. A page inherits these choices through its
ordinary API calls. User-mode SQL reads bypass shared result caches. A trip
cursor belongs to its viewer and uses the current request's authorization for
the next page. [Configuration and scopes](../DEPLOYMENT.md#choose-the-identity-for-each-primitive)

Bind identity at the server operation that owns the Databricks call. Construct
a workspace transport with `workspaceFor(mode, workspace)`, or select the SQL
client with `warehouse(mode)`. Both resolve the delegated credential when the
operation runs. A continuation can therefore use the viewer’s refreshed token
on the next request. When sending a CSV response, bind the credential for its
chunk reads before handing the stream to HTTP. [Workspace transport](../server/src/workspace.ts)
· [Warehouse clients](../server/src/warehouse.ts) · [Genie CSV export](../server/src/genie/service.ts)

Select a Lakebase client with `database(mode)` when constructing a store.
Lakebase shares a lazy pool for app authorization. A delegated operation opens
a scoped client with the viewer’s PostgreSQL role and database credential.
Initialize the schema during target setup. [Lakebase service](../server/src/lakebase.ts) ·
[Lakebase setup](../scripts/setup-lakebase.ts)

## Bound upstream work and verify real requests

Create one concurrency limiter per service instance. The warehouse limiter
shares permits across taxi snapshot queries and analysis report reads. Each
query in an Overview request takes a permit. Genie has its own limiter for
submissions. Apply the deadline to permit acquisition and execution so an
expired request cannot start work after waiting in the queue. Each app process
has its own limits.
[Admission control](../server/src/admission.ts) · [Warehouse service](../server/src/warehouse.ts) ·
[Genie service](../server/src/genie/service.ts)

Put cancellation in the Effect that owns the upstream statement. When its
scope closes, the SQL adapter attempts to cancel a known pending or running
statement. A submission timeout before the statement ID arrives leaves the
outcome uncertain. The adapter retries transient connection errors on metadata
reads and leaves submission recovery to the caller.
[Statement lifecycle](../packages/sql-warehouse/src/internal/execution.ts) ·
[Retry policy](../packages/sql-warehouse/src/internal/transport.ts)

Use the hosted smoke check to exercise the resources through the deployed app
and detect missing grants or setup. Playwright waits for the built app to serve
`/`. Databricks Apps also supports an optional deployment check on any HTTP
path you configure.
[Hosted verification](../DEPLOYMENT.md#verify-the-app) · [Playwright config](../playwright.config.ts) ·
[Databricks deployment health checks](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/app-runtime#configure-a-deployment-health-check)

## Run the examples locally

After `pnpm install --frozen-lockfile`, run the tests that exercise the contract,
request lifecycle, and identity handling with local fixtures. The HTTP contract
test runs the generated client through the real handlers with test Layers.

```sh
node --conditions=development --conditions=workbench-source --import tsx --test server/test/http-api.test.ts client/test/api-client.test.ts \
  client/test/overview.test.ts server/test/analysis-runs.test.ts \
  server/test/current-user.test.ts server/test/lakebase.test.ts \
  server/test/admission.test.ts
```

For browser coverage, install the Playwright browsers, then build and run the
Analysis Runs and Genie tests. These exercise the built UI with fixture API
responses. [Browser setup](../DEPLOYMENT.md#verify-the-app)

```sh
pnpm run build
pnpm run test:browser analysis-runs.spec.ts genie-recovery.spec.ts
```
