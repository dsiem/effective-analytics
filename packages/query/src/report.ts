import { Cache, type Duration, Effect, Exit } from "effect";

import type { CatalogError } from "./catalog.js";
import type { PlanningError } from "./planner.js";
import {
  defaultParameters,
  type ClosedRead,
  type Operations,
  type Prepared,
} from "./compute-plans.js";

/** Prepare a single read for Report.cached. Use compute.prepare for a batch. */
export const prepare = <
  Q extends ClosedRead,
  Target extends string,
  Info extends object,
  E,
>(
  compute: Pick<Operations<Target, Info, E>, "prepare">,
  query: Q,
): Effect.Effect<
  Prepared<Q, Target, Info, E>["all"],
  PlanningError | CatalogError | E
> => Effect.map(compute.prepare({ query }), ({ query }) => query.all);

export interface CacheOptions {
  readonly planTTL: Duration.Input;
  readonly results: {
    readonly capacity: number;
    readonly ttl: Duration.Input;
  };
}

/**
 * Share a prepared read within one fixed data source and authorization context.
 * Pass immutable, decoded inputs. Effect compares plain records structurally.
 * Prepared SQL reads share one key for omitted, undefined and empty inputs.
 * A new plan gets a fresh result cache. Failed and interrupted work can retry.
 * Apply admission and deadlines to the underlying warehouse operations.
 */
export const cached = <Args extends [input?: unknown], A, E, PlanError>(
  prepare: Effect.Effect<(...args: Args) => Effect.Effect<A, E>, PlanError>,
  { planTTL, results }: CacheOptions,
) =>
  Effect.gen(function* () {
    const makePlan = Effect.gen(function* () {
      const read = yield* prepare;
      // The result LRU can evict a slow read during a burst of distinct inputs.
      // Share pending work until completion or the last disconnect, even then.
      const pending = yield* Cache.make({
        capacity: Infinity,
        timeToLive: 0,
        lookup: (args: Args) => read(...args),
      });
      const cache = yield* Cache.makeWith(
        (args: Args) => Cache.get(pending, args),
        {
          capacity: results.capacity,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? results.ttl : 0),
        },
      );
      return (...args: Args) => {
        if (args[0] === undefined && defaultParameters in read) args[0] = {};
        return Cache.get(cache, args);
      };
    });
    const plan = yield* makePlan.pipe(
      Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? planTTL : 0)),
    );
    return (...args: Args) => Effect.flatMap(plan, (lookup) => lookup(...args));
  });
