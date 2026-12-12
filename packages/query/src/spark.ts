import type { Effect } from "effect";
import {
  type Operations,
  type SqlValue,
  type TargetPlan,
} from "./compute-plans.js";
import type { SparkTarget } from "./planner.js";
import type { Statement } from "./query.js";
import { makeSpark } from "./spark-compute.js";
import { sparkParameterName } from "./sql-dialect.js";

export type Parameters = Readonly<Record<string, SqlValue>>;

export type ExecuteSql<E> = (
  statement: string,
  parameters: Parameters,
) => Effect.Effect<readonly object[], E>;

export type Plan<
  Q extends Statement,
  Target extends string = string,
> = TargetPlan<Q, Target, { readonly dialect: "spark" }>;

export interface Compute<Target extends string, E> extends Operations<
  Target,
  { readonly dialect: "spark" },
  E
> {
  /** Share catalog observations across a group of plans for one execution of build. */
  readonly planTogether: <A, Err, R>(
    build: (plan: Compute<Target, E>["plan"]) => Effect.Effect<A, Err, R>,
  ) => Effect.Effect<A, Err, R>;
}

export function make<const Target extends string, E>(
  executeSql: ExecuteSql<E>,
  target: SparkTarget & { readonly id: Target },
): Compute<Target, E> {
  return makeSpark(
    (sql, values) =>
      executeSql(
        sql,
        Object.fromEntries(
          values.map((value, i) => [sparkParameterName(i), value]),
        ),
      ),
    target,
  );
}
