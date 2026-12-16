# Contributing to Effective Analytics

## Run locally

From the repository root, use the Node and pnpm versions pinned in [.nvmrc](.nvmrc) and [package.json](package.json).

```sh
nvm install
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm run build:pages
pnpm exec vite preview --outDir dist/pages
```

Open the printed URL to choose an example. For a development server, follow the [query](apps/query-playground/), [table](apps/table-playground/) or [taxi](apps/taxi-workbench/DEPLOYMENT.md#develop-locally) instructions.

## Verify changes

```sh
pnpm exec playwright install chromium webkit
pnpm run check
pnpm run test:browser
```

The checks build the workspace, lint and type-check the code, run tests, and exercise packed libraries in a separate application. The browser suite covers both playgrounds and the taxi workbench. The Pages smoke test also covers Coffee Shop. The [live Spark test](packages/query/#development) and [hosted Databricks tests](apps/taxi-workbench/DEPLOYMENT.md#run-hosted-browser-tests) require separate setup.

Use `Story.make` to exercise a component through its messages, props and command results. Close the Effect scope so the story checks outstanding work. Use `HtmlScene` to check rendered markup and `HtmlPlay` when an interaction needs mounted children, routing or a service. The taxi workbench plays run with `pnpm run test:play`. For service tests, provide dependencies with layers and advance `TestClock` when elapsed time is part of the behavior.

To verify the Pages site locally, run `pnpm run build:pages` followed by `pnpm run test:pages`. Chromium opens each example under the repository URL and checks that it renders.

Run `pnpm run typecheck` to check the workspace without running tests. Each library uses `effect-tsgo` to report Effect diagnostics alongside TypeScript errors. The query library has its own compiler settings for its public type tests.

To refresh the README screenshots, build the Pages site and run `node scripts/readme-images.mjs`. Review the images in `.github/assets/` before committing them.

## Test native Lakebase isolation

Run this opt-in integration test as a non-root user with PostgreSQL 16 or
later (`initdb`, `pg_ctl` and an SSL-enabled server) and OpenSSL 3 on `PATH`.
No running database or Databricks credentials are needed.

```sh
pnpm install --frozen-lockfile
pnpm run test:lakebase-native
```

The command builds and packs the workspace and Lakebase libraries, then
installs the archives with Effect and `@effect/sql-pg` 4.2.1 in a temporary
consumer using strict peer checks. It exercises the [testing helpers](packages/databricks-lakebase/README.md#test-postgresql-policies-locally)
on a private Unix socket, then starts a disposable TLS cluster on loopback.
Separate migration and runtime logins exercise the grants and row policies. Only the
workspace credential endpoint is simulated.

The first printed backend PID must serve both actors and unbound reads
through rollback, in-flight cancellation, retry and concurrent requests.
The fixture terminates that backend during a transaction, rejects a credential
refresh and checks that a different PID starts with no visible protected rows.
The test stops the cluster and deletes the temporary consumer on exit.
