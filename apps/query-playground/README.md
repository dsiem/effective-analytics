# Effective Query playground

[Run your first query](https://dsiem.github.io/effective-analytics/query/) or read
the [query guide](../../packages/query/README.md). Follow the links below each example for a guided start, or jump straight to [two charts from one query](https://dsiem.github.io/effective-analytics/query/#breakdowns) or [a leaderboard with the wrong winner](https://dsiem.github.io/effective-analytics/query/#tenant).

PostgreSQL runs in a browser worker using PGlite. The Spark SQL comparison generates a plan locally without executing it on a cluster. No server or credentials are needed.

From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm --filter '@effective-analytics/query-playground^...' run build
pnpm --filter @effective-analytics/query-playground run dev
```

Rebuild the library after changing its source. To serve the playground
statically, run `pnpm --filter @effective-analytics/query-playground build` and serve
`apps/query-playground/dist/` over HTTP.

To test the examples in Chromium, run

```sh
pnpm --filter @effective-analytics/query-playground exec playwright install chromium
pnpm --filter @effective-analytics/query-playground test:browser
```
