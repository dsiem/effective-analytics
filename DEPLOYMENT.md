# Deploy the Databricks app

Use the Node version in [.nvmrc](.nvmrc), the pnpm version pinned in
[package.json](package.json), and Databricks CLI 1.26 or later in the 1.x series.
Start in the repository root.

Use a workspace with Databricks Apps, SQL, Genie, Lakebase Autoscaling, and the
NYC taxi sample files. Your deployment identity needs permission to manage the
bundle resources, create a schema in the selected catalog, and grant access to
the app. Lakebase setup needs a PostgreSQL role that can create tables
and grant access. [Lakebase permissions](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/lakebase)

## Set up a target

1. Install dependencies and sign in to your workspace.

   ```sh
   nvm install
   nvm use
   corepack enable
   pnpm install --frozen-lockfile
   databricks auth login --host https://YOUR-WORKSPACE.cloud.databricks.com
   ```

   If you use a named profile, export `DATABRICKS_CONFIG_PROFILE` in your shell.

2. Review the bundle plan. By default, the `dev` target names the app and
   schema `databricks-effect-app-dev` and puts the schema in the `workspace`
   catalog. Set any name overrides before you run the plan. [Choose resource names](#choose-resource-names)

   ```sh
   databricks bundle validate --strict -t dev
   databricks bundle plan -t dev
   ```

3. Set up the taxi demo once per target. The command creates the data resources
   and seeds the taxi snapshot. It deploys Genie and sets up Unity Catalog and
   Lakebase access before it deploys the app release.

   ```sh
   databricks bundle run deploy-taxi-demo -t dev
   ```

   In Databricks Apps, open the app when its status is **Running**.

## Choose the identity for each primitive

Set `auth_modes` and `user_api_scopes` in the target’s bundle variable overrides,
then deploy the app. For example, this configuration uses the viewer’s permissions
for overview queries, trip previews and trip details. Other bindings default to
the app service principal.

```json
{
  "auth_modes": "{\"overview\":\"user\",\"trips\":\"user\",\"tripDetails\":\"user\"}",
  "user_api_scopes": ["sql"]
}
```

For a direct server launch, set `DATABRICKS_AUTH_MODES` to the JSON object
string, for example `'{"overview":"user","tripComments":"app"}'`. Each key accepts
`app` or `user`. The server rejects unknown keys and invalid values at startup.

| Bindings                                                  | Databricks calls                                                                                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata`, `overview`, `trips`, `tripDetails`, `tripMap` | Dataset metadata, chart queries, trip previews and continuations, record details, and map queries respectively.                                                |
| `analysisJob`, `analysisReport`                           | Jobs submission, history and status use the first binding. Reading the SQL report uses the second. The job task executes as its configured `run_as` principal. |
| `genieChat`, `genieAgent`, `genieDownload`                | Chat conversations, Agent conversations, and CSV export respectively. The selected principal needs access to the conversation or result it acts on.            |
| `savedViews`, `tripComments`                              | Reads and writes for each Lakebase store.                                                                                                                      |

User mode consumes the signed-in viewer’s token and ID from the trusted Databricks
Apps proxy. Keep this server behind a proxy that authenticates viewers and
overwrites the forwarded headers. Missing user authorization returns a permission
error. App mode uses the hosted service principal, or the configured workspace
credentials during local development. [Forwarded headers](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/http-headers)

Enable user authorization in the workspace, request the scopes needed by the
chosen bindings, and grant viewers access to the corresponding resources.
Warehouse queries use `sql`, Genie uses `genie`, and CSV chunk retrieval also
uses SQL. Lakebase requires `postgres`, a configured `LAKEBASE_ENDPOINT` and
a user-backed PostgreSQL role named for the viewer's email with the necessary
table grants. [App authorization and supported scopes](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
· [Lakebase roles](https://docs.databricks.com/api/postgres/v1/role)

The Jobs API requires the `jobs` scope. Databricks’ published list of Apps user
authorization scopes currently omits it. A workspace that cannot grant it will
deny delegated Jobs calls. In that workspace, `analysisJob: app` and
`analysisReport: user` allow a viewer-authorized report read.
[Jobs API scope](https://docs.databricks.com/api/jobs/v2/run-now)

## Choose the taxi snapshot dates

Set `snapshot_start_date` and `snapshot_end_date` in the target's
`variable-overrides.json`. Use `YYYY-MM-DD` for both dates. Both are inclusive
and refer to New York local pickup time. The default is January 1 through
February 29, 2016.

To apply new defaults, deploy the bundle and rerun `seed_trip_snapshot`.
To override the dates for one run, pass both job parameters.

```sh
databricks bundle run seed_trip_snapshot -t dev \
  --params snapshot_start_date=2016-02-01,snapshot_end_date=2016-02-15
```

Each month needs a sample yellow taxi CSV with the 19-column schema that
includes pickup and drop-off coordinates. To list the files, run
`LIST '/Volumes/samples/databricks/datasets/nyctaxi/tripdata/yellow/'` in
Databricks SQL. Reruns reuse trip IDs, including when you change the range.

Open the `seed_trip_snapshot` task output to see ingestion counts by source
file. Rejected counts include pickups outside the selected date range.

## Release an app update

Update the bundle resources and sync the source files to the workspace.

```sh
databricks bundle deploy -t dev
```

Deploy the synced source to the app. The CLI starts app compute first if needed.

```sh
databricks bundle run app -t dev
```

## Develop locally

Start the client and API in watch mode using the deployed target's connections.
If you use a named profile, export `DATABRICKS_CONFIG_PROFILE` in your shell first.

```sh
databricks bundle run app-local -t dev
```

Open the frontend URL printed after the API starts. Set `DATABRICKS_APP_PORT`
to choose a different API port, or use `0` to let the OS choose one. The local
API uses your Databricks CLI login and the resources recorded in the deployed
bundle. In both bundle modes, the API reads local settings such as
`GENIE_MAX_CONCURRENCY` from your shell and skips `.env`.

To check the built app with Databricks viewer headers, start it through the
Databricks CLI proxy.

```sh
databricks bundle run app-local-proxy -t dev
```

Open the proxy URL printed by the CLI, usually `http://localhost:8001`. The
proxy forwards your signed-in identity on each request. Run the command again
after editing the app to rebuild it.

If you authenticate with a personal access token, select a named CLI profile
for the proxy.

To supply your own connections, export the settings from `.env.example` or put
them in `.env`, then run `pnpm run dev`.

## Initialize or repair Lakebase

To create the application tables and grant access to the deployed app, run the
setup command as a workspace user with the required PostgreSQL permissions.

```sh
databricks bundle run setup-lakebase -t dev
```

Use the same target as your deployment. The command updates the selected
Lakebase database and can be rerun independently of taxi demo setup.

This release requires the current saved-view schema with a non-null
`last_write` column and nonblank titles. Setup creates new tables.
Existing installations must migrate their data separately before deployment.

For a standalone database, supply its connection settings in your shell or in
`.env` and run `pnpm run db:setup`.

## Verify the app

### Run local checks

Run the Effect UI Play tests to exercise rendered controls, routing and commands against fixture services.

```sh
pnpm run test:play
```

The full check includes these tests. Run Playwright against the built app for browser focus, history, layout and network behavior.

```sh
pnpm exec playwright install chromium webkit
pnpm run check
pnpm run test:browser
```

The package check compiles a separate TypeScript app against the packed
libraries and runs it in Chromium. The taxi browser suite also uses WebKit.

To save screenshots for visual review, run the design tests with capture
enabled. Playwright saves the images in `test-results/`.

```sh
CAPTURE_TEST_SCREENSHOTS=1 pnpm run test:browser design.spec.ts
```

### Check hosted APIs

After a release, run the check to verify SQL queries, trip maps, Lakebase, and
both Genie modes. The check polls the deployed app for up to 10 minutes and
calls its APIs once it reaches `RUNNING`. A local check uses the target's CLI
login. The GitHub workflow supplies a short-lived OAuth token from its federated
identity. The app uses the identities configured for each Genie mode. The check creates and
deletes a temporary saved view and submits one read-only question per mode.

```sh
databricks bundle run check-hosted-apis -t dev
```

Each Genie check has a three-minute deadline. The check fails if either mode
cannot complete or returns a count that differs from the warehouse count.
If the app returns `genie_agent_mode_unavailable`, have a workspace admin
verify that Agent mode is available in the target workspace before rerunning.

### Run hosted browser tests

Run this suite manually with a signed-in Databricks browser session. The
[Deploy workflow](.github/workflows/deploy.yml) runs the hosted API check after
release.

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
They also create, reopen, and delete a temporary saved view in Lakebase.

If the snapshot excludes January 15, 2016, set `DATABRICKS_APP_TEST_DATE` to
an included date in `YYYY-MM-DD`. Choose a day with enough pickups in ZIP
`10001` to scroll through the record list.

```sh
pnpm run test:browser:deployed
```

## Choose resource names

Set workspace-specific values in `.databricks/bundle/dev/variable-overrides.json`.
Create the parent directory if needed. `data_catalog` names an existing Unity
Catalog catalog. The schema defaults to `data_name`. Set `data_schema` to use a
different schema name. Apply name changes by deploying the bundle. Local dev and
the hosted API check use the names recorded in the target's deployment state.

```json
{
  "app_name": "your-app-dev",
  "data_name": "your-data-dev",
  "data_catalog": "workspace"
}
```

For production, use `prod` in the commands and override path. Use distinct app
and data names for each target.

## Release from GitHub Actions

1. Create a GitHub environment called `dev` or `prod`. Configure federation for
   the Databricks service principal and that environment. [GitHub federation guide](https://docs.databricks.com/aws/en/dev-tools/auth/provider-github)
2. In the GitHub environment's **Variables** settings, set `DATABRICKS_HOST` and
   `DATABRICKS_CLIENT_ID`. Set `DATABRICKS_APP_NAME` to the target's `app_name`.
3. Use the same bundle variable values for setup and releases.

   If `dev` uses different identities for setup and releases, set a restricted
   `workspace.root_path` in `databricks.yml`. Give both identities access to the
   path and bundle resources.

   For `prod`, use the production service principal for setup and releases.
   The CLI creates missing folders if the principal has permission. Otherwise,
   have a workspace admin create the bundle folder under `/Workspace/Production`
   and grant the principal `CAN MANAGE`. Restrict write access to that principal.

4. For a new deployment, [set up the target](#set-up-a-target) once from the CLI.

   For app updates, run the [Deploy workflow](.github/workflows/deploy.yml)
   and select the target.
