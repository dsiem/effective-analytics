# Deploy the Databricks app

Use this guide for the full taxi app. To explore the UI without creating
workspace resources, [run the read-only demo](README.md#run-the-demo-locally).

For a first deployment, [set up a target](#set-up-a-target). After that, you
can [develop locally](#develop-locally), [release changes](#release-an-app-update),
or [verify the app](#verify-the-app).

## Set up a target

A target is one installation of the app and its data resources. Start with
`dev`. Setup provisions a SQL warehouse, Jobs, a Genie space, a Lakebase
Autoscaling project, and a Databricks App. Running these resources can incur
workspace charges.

Check these prerequisites before you start.

- Node from [.nvmrc](../../.nvmrc), pnpm from [package.json](../../package.json), and
  Databricks CLI 1.26 or later in the 1.x series.
- Access to the NYC yellow taxi sample files and a catalog in Unity Catalog. Setup needs permission to create a schema, manage the bundle
  resources, and grant the app access. See [which identity needs each grant](../../docs/integration.md#decide-who-can-see-the-data).
- A [Lakebase role](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/lakebase)
  that can create the app schema and tables and grant access.

Run the commands below from `apps/taxi-workbench`. The bundle syncs the workspace root so the app can build its shared packages. The bundle name stays the same so existing targets retain their resource identities.

If you used the previous layout, move your local `.env` and any
`.databricks/bundle/<target>/variable-overrides.json` files into the same
relative paths under `apps/taxi-workbench/`. Review `databricks bundle plan`
before deploying. If you use GitHub Actions, update the repository name in
your federation policy after the rename.

1. Install dependencies and sign in to your workspace.

   ```sh
   nvm install
   nvm use
   corepack enable
   pnpm install --frozen-lockfile
   databricks auth login --host https://YOUR-WORKSPACE.cloud.databricks.com
   ```

   If you use a named profile, export `DATABRICKS_CONFIG_PROFILE` in your shell.

2. Check the names and dates before you create resources. By default, both
   the app and schema are named `databricks-effect-app-dev`. The schema lives
   in the `workspace` catalog. The snapshot covers January and February 2016.
   If needed, [choose resource names](#choose-resource-names) or
   [change the dates](#choose-the-taxi-snapshot-dates) before reviewing the plan.

   ```sh
   databricks bundle validate --strict -t dev
   databricks bundle plan -t dev
   ```

3. Run setup once for this target. The [setup script](scripts/deploy-taxi-demo.mjs)
   seeds the snapshot before creating the Genie space. It grants access to
   the data and initializes Lakebase before starting the app.

   ```sh
   databricks bundle run deploy-taxi-demo -t dev
   ```

4. In Databricks Apps, open the app when its status is **Running**. Check that
   **Trip overview** shows trips in your date range. To verify workspace grants
   and connections, [run the hosted browser tests](#run-hosted-browser-tests).

## Develop locally

Start the client and API in watch mode using the deployed target's connections.
If you use a named profile, export `DATABRICKS_CONFIG_PROFILE` in your shell first.

```sh
databricks bundle run app-local -t dev
```

Open the frontend URL printed after the API starts. Set `DATABRICKS_APP_PORT`
to choose a different API port, or use `0` to let the OS choose one. The local
API uses your Databricks CLI login and the resources recorded in the deployed
bundle. Local writes reach that same target.

The built server also defaults to loopback. The hosted bundle explicitly sets
`APP_BIND_HOST=0.0.0.0` behind the Databricks authentication proxy. If you
manage an existing deployment outside the bundle, set that variable in the
hosted app configuration before upgrading. Keep local servers on loopback
because API requests use the server’s credentials.

To check the built app with Databricks viewer headers, start it through the
Databricks CLI proxy.

```sh
databricks bundle run app-local-proxy -t dev
```

Open the proxy URL printed by the CLI, usually `http://localhost:8001`. The
proxy forwards your signed-in identity on each request. Run the command again
after editing the app to rebuild it.

For token authentication, select a named CLI profile for the proxy. Both
bundle commands read settings such as `GENIE_MAX_CONCURRENCY` from your shell
and skip `.env`.

To supply your own connections, copy [.env.example](.env.example) to `.env`,
fill in the values, and run `pnpm run dev`. You can also export the values
in your shell.

## Release an app update

After the initial setup, deploy the bundle to sync resources and source files,
then start the release. The CLI starts app compute if needed.

```sh
databricks bundle deploy -t dev
databricks bundle run app -t dev
```

For the first release with private views, run
`databricks bundle run setup-lakebase -t dev` between the two commands
above using the setup identity. Do this before the first GitHub deployment
of this release as well. The new `app.user_saved_views` table starts empty.
The app leaves the previous table and trip comments untouched. Repeating
setup preserves views created in the new table.

On each deployment or start, Databricks [checks the app](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/app-runtime#configure-a-deployment-health-check)
by requesting `/`, as configured in [app.yaml](../../app.yaml). The app has five
minutes to serve its built home page with a successful HTTP status. If the
check fails, inspect the deployment logs.

This check can pass while a workspace service is unavailable. After changing
resources or permissions, [run the hosted browser tests](#run-hosted-browser-tests).

## Choose resource names

Set workspace-specific values in `.databricks/bundle/dev/variable-overrides.json`.
Create the parent directory if needed. `data_catalog` names an existing
catalog in Unity Catalog. By default, `data_name` also names the schema.
Set `data_schema` to choose a separate schema name. Local development uses
the deployed target's resource names.

```json
{
  "app_name": "your-app-dev",
  "data_name": "your-data-dev",
  "data_catalog": "workspace"
}
```

For production, use `prod` in the commands and override path. Use distinct app
and data names for each target.

## Choose the taxi snapshot dates

Each seed run replaces the published snapshot and preserves IDs for trips
that appear again. To set the range, add `snapshot_start_date` and
`snapshot_end_date` to the [target overrides](#choose-resource-names). Use
`YYYY-MM-DD` for both dates. The range includes both days in New York local
pickup time. The default is January 1 through February 29, 2016.

Initial setup uses these dates. To apply changes later, deploy the bundle
and rerun `seed_trip_snapshot`.
To override the dates for one run, pass both job parameters.

```sh
databricks bundle run seed_trip_snapshot -t dev \
  --params snapshot_start_date=2016-02-01,snapshot_end_date=2016-02-15
```

Each month needs a sample yellow taxi CSV with the 19-column schema that
includes pickup and drop-off coordinates. To list the files, run
`LIST '/Volumes/samples/databricks/datasets/nyctaxi/tripdata/yellow/'` in
Databricks SQL.

Open the `seed_trip_snapshot` task output to see ingestion counts by source
file. Rejected counts include pickups outside the selected date range.

## Set up Lakebase separately

Initial setup creates `app.user_saved_views` and `app.trip_comments` and grants
the app access. App startup leaves the schema alone. To repeat setup, use a
workspace identity with the [required PostgreSQL permissions](#set-up-a-target).

```sh
databricks bundle run setup-lakebase -t dev
```

See the [table definitions and grants](server/src/lakebase-schema.ts).

Before upgrading an existing deployment, run this read-only check in Lakebase
to find trip comments with missing or nonnumeric measures.

```sql
SELECT id, trip_key
FROM app.trip_comments
WHERE jsonb_typeof(trip -> 'distance') IS DISTINCT FROM 'number'
   OR jsonb_typeof(trip -> 'fare') IS DISTINCT FROM 'number'
   OR jsonb_typeof(trip -> 'duration') IS DISTINCT FROM 'number';
```

Restore the missing measures from the original trip data before deploying.
Reads and writes both require finite numbers for all three measures. One
invalid snapshot prevents its page of comments from loading. The `details`
field remains optional.

For a standalone database, supply its connection settings in your shell or in
`.env` and run `pnpm run db:setup`.

## Verify the app

### Run local checks

For a UI change, start with the Effect UI Play tests. They exercise controls,
routing, and commands with local fixtures.

```sh
pnpm run test:play
```

Before a release, run the full check and the browser suite. The full check
includes the Play tests and builds the app that Playwright serves.

```sh
pnpm exec playwright install chromium webkit
pnpm -w run check
pnpm run test:browser
```

The package check compiles a separate TypeScript app against the packed
libraries and runs it in Chromium.

### Choose a test for a UI change

Use Effect UI Play for validation, request payloads, and state changes. Drive
the controls and check the result or the outgoing request. Use Playwright
when the browser matters, for example for focus, history, scrolling, or layout.
Wait for the field to receive focus or the result to appear. For layout, check
that people can read the content and reach the controls at representative
screen sizes. The helpers in `client/test/browser/layout.ts` check for page
overflow and controls covered by other elements.

Chromium runs every browser test. Add `@webkit` to a test title when a second
engine exercises a browser-specific risk. To run the wider WebKit suite
locally, use `EXTENDED_WEBKIT=1 pnpm run test:browser --project=webkit`.
The screenshot walkthrough and CSV download stay Chromium-only. On failure,
CI keeps Playwright traces in the workflow artifacts for seven days.

To save screenshots for visual review, run the design tests with capture
enabled. Playwright saves the images in `test-results/`.

```sh
CAPTURE_TEST_SCREENSHOTS=1 pnpm run test:browser design.spec.ts
```

### Run hosted browser tests

Run this suite manually with a signed-in Databricks browser session. The
[Deploy workflow](../../.github/workflows/deploy.yml) relies on the Databricks
startup check and leaves live integration tests to this suite.

Use a test deployment and an account with `CAN USE` permission on the app. Set
`DATABRICKS_APP_URL` to the URL shown in Databricks Apps.

```sh
export DATABRICKS_APP_URL='https://YOUR-APP.databricksapps.com'
pnpm exec playwright install chromium
mkdir -p .databricks
(
  umask 077
  pnpm exec playwright open --save-storage=.databricks/playwright-auth.json "$DATABRICKS_APP_URL"
)
```

Sign in to Databricks and close Chromium once the app loads. Keep the session
file local and repeat the sign-in when it expires. If you use a different
session file, set `DATABRICKS_APP_STORAGE_STATE` to its path.

The tests cover trip filtering, scrolling, source details, and map hotspots.
They create, reopen, and delete a temporary saved view in Lakebase. They also
submit one question each to Genie Chat and Agent using the app identity.
Both answers must return a single `total_trips` count that matches the full
snapshot. These requests can incur workspace charges. If Agent mode is
unavailable, check with your workspace admin.

If the snapshot excludes January 15, 2016, set `DATABRICKS_APP_TEST_DATE` to
an included date in `YYYY-MM-DD`. Choose a day with enough pickups in ZIP
`10001` to scroll through the record list.

```sh
pnpm run test:browser:deployed
```

## Release from GitHub Actions

1. Create a GitHub environment called `dev` or `prod`. Configure federation for
   the Databricks service principal and that environment. [GitHub federation guide](https://docs.databricks.com/aws/en/dev-tools/auth/provider-github)
2. In the GitHub environment's **Variables** settings, set `DATABRICKS_HOST` and
   `DATABRICKS_CLIENT_ID`. Set `DATABRICKS_APP_NAME` to the target's `app_name`.
3. Match the bundle variables used for setup. The workflow passes the app
   name explicitly. If you changed other defaults locally, set the matching
   `BUNDLE_VAR_<name>` values in the workflow or define them in the bundle.
   The runner cannot read your local `variable-overrides.json`.

   If `dev` uses different identities for setup and releases, set a restricted
   `workspace.root_path` in `databricks.yml`. Give both identities access to the
   path and bundle resources.

   For `prod`, use the production service principal for setup and releases.
   The CLI creates missing folders if the principal has permission. Otherwise,
   have a workspace admin create the bundle folder under `/Workspace/Production`
   and grant the principal `CAN MANAGE`. Restrict write access to that principal.

4. For a new deployment, [set up the target](#set-up-a-target) once from the CLI.

   For app updates, run the [Deploy workflow](../../.github/workflows/deploy.yml)
   and select the target.

## Publish the read-only demo on GitHub Pages

In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**.
The [GitHub Pages demo workflow](../../.github/workflows/pages.yml) publishes the
taxi demo alongside the query and table playgrounds on pushes to `main`.

[Preview the same build locally](README.md#run-the-demo-locally) before publishing.
