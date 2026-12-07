# Effective Query playground

[Try the lessons](https://dsiem.github.io/effective-analytics/query/) or read
the [query guide](../../packages/query/README.md). Each lesson runs PostgreSQL
in a browser worker using PGlite. No database server or credentials are needed.

From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm --filter @dsiem/query build
pnpm --filter @dsiem/query-playground dev
```

Rebuild the library after changing its source. To serve the playground
statically, run `pnpm --filter @dsiem/query-playground build` and serve
`apps/query-playground/dist/` over HTTP.

To exercise the lessons in Chromium, run

```sh
pnpm --filter @dsiem/query-playground exec playwright install chromium
pnpm --filter @dsiem/query-playground test:browser
```
