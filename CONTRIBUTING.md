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

Open the printed URL to choose a browser example. For a server-rendered Databricks App, run `pnpm starter` from the root and follow [Order Insights](apps/order-insights/). For a development server, follow the [query](apps/query-playground/), [table](apps/table-playground/) or [taxi](apps/taxi-workbench/DEPLOYMENT.md#develop-locally) instructions.

## Verify changes

```sh
pnpm exec playwright install chromium webkit
pnpm run check
pnpm run test:browser
```

The checks build the workspace, lint and type-check the code, run tests, and exercise packed libraries in a separate application. The browser suite covers the three Pages examples. `pnpm run test:dist` also exercises Order Insights in Chromium, boots its staged bundle against a simulated warehouse and installs an independent starter project. The [live Spark test](packages/query/#development) and [hosted Databricks tests](apps/taxi-workbench/DEPLOYMENT.md#run-hosted-browser-tests) require separate setup.

Use `Story.make` to exercise a component through its messages, props and command results. Close the Effect scope so the story checks outstanding work. Use `HtmlScene` to check rendered markup and `HtmlPlay` when an interaction needs mounted children, routing or a service. The taxi workbench plays run with `pnpm run test:play`. For service tests, provide dependencies with layers and advance `TestClock` when elapsed time is part of the behavior.

To verify the Pages site locally, run `pnpm run build:pages` followed by `pnpm run test:pages`. Chromium opens each example under the repository URL and checks that it renders.

Run `pnpm run typecheck` to check the workspace without running tests. Each library uses `effect-tsgo` to report Effect diagnostics alongside TypeScript errors. The query library has its own compiler settings for its public type tests.

To refresh the README screenshots, build the Pages site and run `node scripts/readme-images.mjs`. Review both images in `.github/assets/` before committing them.
