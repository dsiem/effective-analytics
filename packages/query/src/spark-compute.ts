import { Cache, Effect } from "effect";
import {
  decodeExactlyOne,
  makePlans,
  type SqlValue,
  type ReadCell,
} from "./compute-plans.js";
import type { SparkTarget } from "./planner.js";
import type { Command, Query } from "./query.js";
import { describeTable, validateSparkCatalog } from "./spark-catalog.js";
import type { Plan, Compute } from "./spark.js";

export type ExecuteOrdered<E> = (
  statement: string,
  values: readonly SqlValue[],
) => Effect.Effect<readonly object[], E>;

export function makeSpark<const Target extends string, E>(
  executeSql: ExecuteOrdered<E>,
  target: SparkTarget & { readonly id: Target },
  readCell?: ReadCell,
): Compute<Target, E> {
  const describe = describeTable(executeSql);
  const { checked, planDynamic, planWith } = makePlans(
    { ...target, dialect: "spark" },
    {},
    (sources) => validateSparkCatalog(describe, sources),
    readCell,
  );
  const submit = <Q extends Query | Command>(
    plan: Plan<Q, Target>,
    input: unknown,
    kind: "read" | "command",
  ) =>
    Effect.gen(function* () {
      const program = yield* checked(plan, kind);
      const values = yield* program.encode(input);
      const rows = yield* executeSql(program.sql, values);
      return { rows, decode: program.decode };
    });

  const execute = <Q extends Query>(plan: Plan<Q, Target>, input: unknown) =>
    Effect.gen(function* () {
      const { rows, decode } = yield* submit(plan, input, "read");
      return yield* Effect.forEach(rows, decode);
    });
  return {
    plan: planDynamic,
    planTogether: (build) =>
      Effect.gen(function* () {
        const tables = yield* Cache.make({
          lookup: describe,
          capacity: Infinity,
        });
        return yield* build(
          planWith((sources) =>
            validateSparkCatalog((table) => Cache.get(tables, table), sources),
          ),
        );
      }),
    planDynamic,
    run: (query, ...[input = {}]) =>
      Effect.flatMap(planDynamic(query), (plan) => execute(plan, input)),
    execute,
    exactlyOne: (plan, input) =>
      Effect.flatMap(submit(plan, input, "read"), ({ rows, decode }) =>
        decodeExactlyOne(rows, decode),
      ),
    write: (plan, input) => Effect.asVoid(submit(plan, input, "command")),
  };
}
