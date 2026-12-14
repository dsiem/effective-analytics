import { readFile, writeFile } from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag, CliError } from "effect/cli";
import {
  loadMetadata,
  Problem,
  problem,
  render,
  tableName,
} from "./catalog.js";
import { create } from "./create.js";

const flag = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);
const selection = {
  schema: flag(
    "schema",
    "Use local DESCRIBE JSON instead of contacting Databricks",
  ),
  columns: flag(
    "columns",
    "Comma-separated physical column names, in display order",
  ),
};
const model = (
  name: string,
  options: { schema: Option.Option<string>; columns: Option.Option<string> },
  relation?: string,
) =>
  Effect.gen(function* () {
    const table = yield* Effect.try({
      try: () => tableName(name),
      catch: asProblem,
    });
    const metadata = yield* loadMetadata(
      table,
      Option.getOrUndefined(options.schema),
    );
    return yield* Effect.try({
      try: () =>
        render(
          table,
          metadata,
          Option.getOrUndefined(options.columns),
          relation,
        ),
      catch: asProblem,
    });
  });
function asProblem(error: unknown) {
  return error instanceof Problem
    ? error
    : problem(
        "Could not prepare the application. Check the destination and workspace build.",
      );
}
const inspect = Command.make(
  "inspect",
  {
    table: Argument.String("catalog.schema.table"),
    ...selection,
    relation: flag(
      "relation",
      "Name a second logical relation, for example Hubs (default Records)",
    ),
    out: flag("out", "Write a new TypeScript file"),
    check: flag(
      "check",
      "Compare with a previously generated file without changing it",
    ),
  },
  Effect.fn(function* (args) {
    if (Option.isSome(args.out) && Option.isSome(args.check))
      return yield* problem("Choose --out or --check.");
    const { fields } = yield* model(
      args.table,
      args,
      Option.getOrUndefined(args.relation),
    );
    if (Option.isSome(args.check)) {
      const path = args.check.value;
      const existing = yield* Effect.tryPromise({
        try: () => readFile(path, "utf8"),
        catch: () => problem("Cannot read " + path),
      });
      if (existing !== fields)
        return yield* problem(
          "Column declaration changed. Run inspect without --check and review the diff.",
        );
      return yield* Console.log("Columns match.");
    }
    if (Option.isSome(args.out)) {
      const path = args.out.value;
      return yield* Effect.tryPromise({
        try: () => writeFile(path, fields, { flag: "wx" }),
        catch: () => problem("Choose a new, writable file for --out."),
      });
    }
    yield* Console.log(fields.trimEnd());
  }),
).pipe(
  Command.withDescription(
    "Describe a table and print an editable Effect Query relation. Reads metadata only.",
  ),
  Command.withExamples([
    {
      command: "pnpm ea inspect main.sales.orders --columns region,units",
      description: "Print two columns in display order",
    },
    {
      command:
        "pnpm ea inspect main.ops.hubs --relation Hubs --out ../dispatch/src/hubs.ts",
      description: "Declare a second table for a join",
    },
    {
      command:
        "pnpm ea inspect main.sales.orders --schema apps/starter/test/orders.json",
      description: "Try local metadata without a workspace",
    },
  ]),
);

const generate = Command.make(
  "create",
  {
    directory: Argument.String("directory"),
    workflow: Flag.Boolean("workflow").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Include request reviews with local SQLite and optional hosted Lakebase",
      ),
    ),
    table: flag(
      "table",
      "Bind catalog.schema.table using viewer permissions on deployment",
    ),
    ...selection,
  },
  Effect.fn(function* (args) {
    if (
      Option.isNone(args.table) &&
      (Option.isSome(args.schema) || Option.isSome(args.columns))
    )
      return yield* problem("Supply --table with --schema or --columns.");
    const source = Option.isSome(args.table)
      ? yield* model(args.table.value, args)
      : undefined;
    yield* Effect.tryPromise({
      try: () => create(args.directory, source, args.workflow),
      catch: asProblem,
    });
    yield* Console.log(
      `\n  ✓  Created ${args.directory}\n\n  Local     DuckDB · synthetic rows${args.workflow ? "\n  Workflow  /request → /reviews · local SQLite, optional hosted Lakebase" : ""}\n  Hosted    ${source ? "Databricks SQL · viewer permissions" : "DuckDB · synthetic rows"}\n\n  cd '${args.directory.replaceAll("'", "'\\''")}'\n  pnpm install\n  pnpm dev\n\n  Open the URL Vite prints. Edit src/report.ts and src/chart.ts.\n`,
    );
  }),
).pipe(
  Command.withDescription(
    "Create an independent dashboard with synthetic data, tests and a project skill.",
  ),
  Command.withExamples([
    {
      command: "pnpm ea create ../studio-orders",
      description: "Start locally with DuckDB",
    },
    {
      command: "pnpm ea create ../approvals --workflow",
      description: "Practice validated writes and reviews locally",
    },
    {
      command:
        "pnpm ea create ../orders --table main.sales.orders --columns region,units",
      description: "Use viewer permissions on Databricks",
    },
  ]),
);

const ea = Command.make("ea").pipe(
  Command.withDescription(
    "Effective Analytics · Start with pnpm ea create my-report",
  ),
  Command.withSubcommands([generate, inspect]),
);
NodeRuntime.runMain(
  Command.run(ea, { version: "0.1.0" }).pipe(
    Effect.provide(NodeServices.layer),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!CliError.isCliError(error)) yield* Console.error(error.message);
        process.exitCode = 1;
      }),
    ),
  ),
);
