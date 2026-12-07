# Working on Effective Analytics Workbench

This is a Databricks analytics starter and a set of reusable Effect libraries.
The NYC taxi app demonstrates both. A reader should be able to explain a
chart by inspecting the underlying records and asking Genie about the same
selection. A developer should be able to reuse a report without adopting the
taxi dataset or the whole app.

## Where to start

The [architecture guide](docs/architecture.md) explains where code belongs
and why the live app and demo share one UI.

| Task                                  | Start here                                                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change a measure, filter, or endpoint | [Trace a measure](docs/integration.md#trace-a-measure-from-sql-to-the-screen), [shared API](packages/taxi-contracts/src/api.ts), [handlers](server/src/routes.ts) |
| Change a screen or navigation         | [Workspace](client/src/app/component.ts), [routes](client/src/app/route.ts), [features](client/src/features)                                                      |
| Change a table or shared control      | [Table behavior and design](docs/table/README.md), [Workbench UI](packages/workbench-ui/README.md)                                                                |
| Change a reusable library             | [Package boundaries](docs/architecture.md#what-belongs-in-a-package) and the affected package README                                                              |
| Change the public demo                | [Run the demo](README.md#run-the-demo-locally), [fixture API](client/demo/api.ts)                                                                                 |
| Change jobs, storage, or permissions  | [Deployment](DEPLOYMENT.md), [access model](docs/integration.md#decide-who-can-see-the-data), [bundle resources](resources)                                       |

## Follow local conventions

- Keep taxi fields, labels, and policies in the app or `taxi-contracts`.
  Import shared TypeScript through `@dsiem/*` package exports. Edit sources
  and rebuild generated `dist/` files.
- Follow the installed Effect version and nearby examples. Use Effect Schema
  at data boundaries, tagged failures for expected errors, and layers to
  supply services. Keep relative `.js` imports in NodeNext code. The Vite
  client generally omits extensions.
- Keep applied filters in the URL. Preserve the distinction between loaded
  rows and the full selection. Check the read-only demo when changing data
  shapes, routes, or requests.
- Reuse Workbench controls and theme variables. For UI changes, check
  keyboard access, narrow layouts, and both themes where affected.
- In UI copy and docs, use the screen's own labels, name the units and row
  scope, and give an example the reader can reproduce.
- Use Oxfmt and type-aware Oxlint. For focused formatting, run
  `pnpm exec oxfmt --write <files>`. CI checks Conventional Commits on PRs.

## Work locally

From the root, use the Node version in [.nvmrc](.nvmrc) and Corepack for
the pnpm version in [package.json](package.json). Run
`pnpm install --frozen-lockfile`.

For a credential-free preview, run `pnpm run build:pages`, then
`pnpm exec vite preview --config vite.pages.config.mjs`. Rebuild after edits.

For [live development](DEPLOYMENT.md#develop-locally), keep the server on
loopback. Local writes reach the selected workspace.
[Hosted browser tests](DEPLOYMENT.md#run-hosted-browser-tests) create a
temporary saved view and submit Genie questions that can incur charges.
Use a live target only when the task calls for it. Keep tokens, `.env`, and
saved browser sessions out of commits and logs.

## Verify the behavior

Start with a test that observes the changed result. Report what ran and
any gaps. See [test selection](DEPLOYMENT.md#choose-a-test-for-a-ui-change).

- For one Node test under `server/test`, `client/test`, or `test`, substitute
  its path in this command. Both conditions matter for workspace imports.

  ```sh
  node --conditions=development --conditions=workbench-source --import tsx --test server/test/overview.test.ts
  ```

- For a package, use its test script where available, for example
  `pnpm --filter @dsiem/workbench-ui test`. For UI interactions and request
  payloads, use `pnpm run test:play`.
- For browser behavior, rebuild with `pnpm run build` before
  `pnpm run test:browser`. Playwright serves the built app. For demo changes,
  also build Pages and try the [two-fare walkthrough](README.md).
- To match [CI](.github/workflows/ci.yml), install browsers once with
  `pnpm exec playwright install chromium webkit`. Run `pnpm run check`
  (lint, formatting, types, tests, build, and distribution tests), then
  `pnpm run test:browser`. Distribution tests also need Chromium.
  [Pages builds separately](.github/workflows/pages.yml).

## Code Review Rules

- For changes to data access, check who can read cached results, reports,
  and exports. The deployed app queries as its service principal.
- For writes and long-running operations, check navigation and retries after
  a lost response. Look for duplicate submissions or stale results.
- For public package changes, check the packed consumer in `test/built`.
  Source imports can hide missing exports or styles.

## Keep guidance current

When a decision changes, update the relevant guide or package example with
the reason and a way to check it. Keep this file for recurring instructions
that apply across the repository.
