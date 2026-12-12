import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { page } from "./dist/src/page.js";
import { days, localReport, products } from "./dist/src/report.js";

const output = process.argv[2];
mkdirSync(output, { recursive: true });
copyFileSync(
  new URL("./dist/src/style.css", import.meta.url),
  join(output, "style.css"),
);

const filename = (day, drink) =>
  day === days[0] && drink === "All"
    ? "index.html"
    : `${day}-${drink.toLowerCase().replaceAll(" ", "-")}.html`;

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* localReport;
      for (const day of days) {
        const rows = yield* run({ day, product: "All" });
        for (const product of products) {
          writeFileSync(
            join(output, filename(day, product)),
            page({ day, product }, rows, {
              sales: filename,
              css: "./style.css",
              examples: "../",
            }),
          );
        }
      }
    }),
  ),
);
