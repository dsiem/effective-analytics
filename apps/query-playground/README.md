# Effective Query playground

[Try the lessons](https://dsiem.github.io/effective-analytics/query/) or read
the [query guide](../../packages/query/README.md). Each lesson runs PostgreSQL
in a browser worker using PGlite. No database server or credentials are needed.

From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/query build
pnpm --filter @effective-analytics/query-playground dev
```

Rebuild the library after changing its source. To serve the playground
statically, run `pnpm --filter @effective-analytics/query-playground build` and serve
`apps/query-playground/dist/` over HTTP.

To exercise the lessons in Chromium, run

```sh
pnpm --filter @effective-analytics/query-playground exec playwright install chromium
pnpm --filter @effective-analytics/query-playground test:browser
```
