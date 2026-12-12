# Table playground

Explore four days of fictional solar readings with
[`localTable`](../../packages/table/README.md).
The example runs entirely in your browser.

From the repository root, install dependencies, build the shared packages,
and start Vite.

```sh
pnpm install --frozen-lockfile
pnpm --filter '@effective-analytics/table-playground^...' run build
pnpm --filter @effective-analytics/table-playground run dev
```

Select **Energy (kWh)**. The market roof comes first with **136 kWh** on
June 4. Open **Explore** and choose **Roof** to narrow the table to one site.
Reload to start over.

To try your own data, replace the columns and rows in [main.ts](main.ts).
Use a string for each value and `null` for a missing reading. The column
kind determines how the table compares those strings. For example, the
energy column sorts 136 above 92 because its kind is `number`.

The playground imports `localTable` from [`@effective-analytics/table`](../../packages/table/).
The [examples stylesheet](../../docs/examples.css) includes the table styles.
For a standalone table, import `@effective-analytics/table/styles.css`.
