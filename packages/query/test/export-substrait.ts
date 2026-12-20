// Binary fixtures for the separate Python consumer job.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import { Q } from "@effective-analytics/query";
import { exportRead } from "@effective-analytics/query/substrait";
import {
  report,
  source,
  literal,
  summary,
  ranked,
  restricted,
  options,
  table,
} from "./substrait-fixture.js";

const directory = process.argv[2];
if (!directory) throw new Error("Specify a fixture output directory");
for (const [name, query, minimum, batch = "scores"] of [
  ["report", report, 5],
  ["mixed", report, 5, "Scores"],
  ["dotted", report, 5, "scores.by.day"],
  ["quoted", report, 5, 'Team "A"'],
  ["literal", literal, 5],
  ["second", report, 8],
  ["negative", report, -2147483648],
  ["null", Q.where(table, (r) => Q.eq(r.score, null)), 5],
  ["combined", Q.groupCount(report, () => ({}), "n"), 5],
  ["zero", report, 0],
  ["restricted", restricted, 8],
  ["ranked", ranked, 5],
  ["summary", summary, 5],
  [
    "groups",
    table.pipe(
      Q.groupCount((r) => ({ score: r.score }), "n"),
      Q.orderBy((r) => [Q.asc(r.score)]),
    ),
    5,
  ],
] as const) {
  const { bytes, ...manifest } = await Effect.runPromise(
    exportRead(query, {
      profile: options.profile,
      sources: [{ source, name: batch }],
      input: { minimum },
    }),
  );
  await writeFile(join(directory, name + ".bin"), bytes);
  await writeFile(join(directory, name + ".json"), JSON.stringify(manifest));
}
