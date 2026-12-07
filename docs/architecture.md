# How the workbench fits together

The [taxi walkthrough](../README.md) doubles as a check on the design. For
January 4, 2016 and pickup ZIP `10001`, the demo shows a $7.50 average.
The explorer shows the $7 and $8 fares behind it. If those answers diverge,
check which rows each screen used before changing the calculation.

## One workspace, two ways to supply data

Both entry points mount the same Effect UI [Workbench](../client/src/app/component.ts).
They supply different routing and API layers.

- The [live client](../client/src/main.ts) uses browser paths and a
  [typed HTTP client](../client/src/lib/api-client.ts). The
  [server entry point](../server/src/main.ts) assembles Effect layers for
  the HTTP server, workspace connections, and application services.
- The [Pages demo](../client/demo/main.ts) uses hash routes so deep links
  work on a static host. Its [fixture API](../client/demo/api.ts) answers
  reads in the browser. It exposes a sample report and returns explicit
  service errors for unavailable operations such as posting comments,
  starting jobs, and asking Genie. Keep the demo usable without credentials.

[AppApi](../packages/taxi-contracts/src/api.ts) defines requests, successes,
and errors for both paths. On the server, [routes](../server/src/routes.ts)
connect handlers to services. The [API boundary](../server/src/api-boundary.ts)
maps failures to public responses. For a contract change, check the caller,
the handler, the demo response, and fixtures in `client/test` and `server/test`.
The [integration guide](integration.md#trace-a-measure-from-sql-to-the-screen)
follows one field through all of these layers.

## What belongs in a package

Use the taxi app for decisions that depend on this dataset. For example,
pickup ZIP is text and the end date includes the whole pickup day. The
[snapshot](../server/src/taxi/snapshot.ts) defines those predicates once,
quotes table identifiers, and binds values. The reusable dataset helper
combines predicates without knowing what a trip is.

| Package                                                | Responsibility                                                                                                       |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| [taxi-contracts](../packages/taxi-contracts/src)       | Private application schemas, page paths, and API. Shared by browser and server.                                      |
| [workbench-core](../packages/workbench-core/README.md) | Dataset queries, record previews, saved views, comments, and job workflows that other datasets can use.              |
| [workbench-ui](../packages/workbench-ui/README.md)     | Effect UI controls, reports, tables, workspace layout, interaction state, and styles for embedded and full-page use. |
| [sql-warehouse](../packages/sql-warehouse/README.md)   | Databricks SQL execution, paging, and decoding JSON or Arrow results.                                                |
| [genie-client](../packages/genie-client/README.md)     | Server-side Genie conversations, results, and report context. The app owns viewer access.                            |

Source tests can pass while a consumer cannot import a built module. When
changing a public export, check the package manifest, README example, and
[consumer tests](../test/built). Run `pnpm run build` before `pnpm run test:dist`
to exercise current output. The inventory example there helps catch accidental
dependencies on the taxi app.

## Which rows a reader sees

The filter form owns unfinished edits. The [route](../client/src/app/route.ts)
holds the applied selection so refresh, sharing, and browser history work.
Invalid links need a correction path before a warehouse request. When adding
a [workspace filter](integration.md#add-a-filter-that-follows-the-reader),
check the overview, trip list, map (`client/src/features/gps`), saved views,
and the context sent to Genie.

The overview and map describe the full selection. Trip explorer can show
only a capped preview. Its table rules have a separate scope.

- `preview` filters and sorts loaded rows. Zero matches can mean that a
  matching trip lies beyond the preview.
- `refine` applies rules within the workspace selection in the warehouse
  before the cap. The result can still be a preview.

Neither changes the workspace selection. For rule changes, compare local
and warehouse behavior on the same rows, including ties, empty values, and
ZIP codes with leading zeros. See [table semantics](table/README.md#which-rows-are-included)
and the [refinement schema](../packages/taxi-contracts/src/trip-refinement.ts).

## Where state and styles live

Features under [client/src/features](../client/src/features) group models,
messages, updates, and views. Follow a nearby feature of similar size.
Use queries for reads such as the [overview](../client/src/features/overview/query.ts).
Use commands for effects such as [submitting an analysis](../client/src/features/analysis-runs/commands.ts).
Keep rendering separate from those effects.

Choose the owner by what must survive navigation. A page can release its
reads when the reader leaves. A pending comment or saved view write must
still finish. The workspace also keeps the [Genie conversation](../client/src/features/genie/conversation.ts)
available across pages. Capture question context at submission so a later
filter change cannot alter what the answer refers to.

The shared UI uses compact controls, neutral surfaces, and color to distinguish
data and interaction states. Reuse the [theme variables](../packages/workbench-ui/css/theme.css)
and scope package rules under `[data-workbench]` so an embedded report can
coexist with its host. Keep layout required for interaction in
[structure.css](../packages/workbench-ui/structure.css). Consumers can supply
their own [visual theme](../packages/workbench-ui/README.md#style-the-report).
Keep taxi-specific styles beside the feature. The [app stylesheet](../client/src/styles.css)
imports package CSS source so edits appear during development.

## What crosses the workspace boundary

The [bundle](../databricks.yml) ties together [resource definitions](../resources),
[jobs](../jobs), and [setup and release scripts](../scripts). Check both
configuration and runtime consumers when renaming a resource or changing a grant.

- **Access.** Deployed queries use the app service principal. Viewer identity
  supports attribution and [Genie conversation access](../server/src/genie/access.ts).
  Saved views, comments, and some query results are shared. For viewer-specific
  permissions, review caches, detail reads, reports, and exports together.
  The [access guide](integration.md#decide-who-can-see-the-data) describes a
  two-viewer check.
- **Storage.** Lakebase holds collaboration data. Changes to tables or grants
  affect [explicit setup](../server/src/lakebase-schema.ts) as well as runtime
  queries. Check existing installations and fresh setup.
- **Retries.** A lost response can follow a successful write. Preserve request
  IDs on retry where supported. For [analysis runs](integration.md#run-an-analysis-that-takes-longer-than-a-request),
  reopen the run and retry the report read. For [Genie](integration.md#give-genie-the-context-behind-a-question),
  retain the operation IDs needed to resume polling.
- **Deadlines.** Warehouse queries share capacity across requests. Count time
  waiting for a slot against the [request deadline](../server/src/admission.ts)
  so an expired request cannot start more work.
