import { Cache, Context, Duration, Effect, Exit, Option } from "effect";
import { queryOwner } from "./workspace.js";

export const queryCacheTTL = (options: {
  readonly capacity: number;
  readonly timeToLive?: Duration.Input;
}) =>
  Effect.gen(function* () {
    const { capacity } = options;
    if (!Number.isSafeInteger(capacity) || capacity < 1)
      return yield* Effect.die(
        new RangeError("Expected a positive query cache capacity"),
      );
    const ttl = Duration.fromInputUnsafe(options.timeToLive ?? 0);
    if (!Duration.isFinite(ttl) || Duration.isNegative(ttl))
      return yield* Effect.die(
        new RangeError("Expected a finite non-negative query cache TTL"),
      );

    return ttl;
  });

export const makePending = <K, A, E, R>(
  lookup: (key: K) => Effect.Effect<A, E, R>,
) =>
  Cache.makeWith(lookup, {
    capacity: Infinity,
    requireServicesAt: "lookup",
    timeToLive: () => 0,
  }).pipe(Effect.updateContext<never, never>(() => Context.empty()));

/**
 * Allocate once per read and source, outside request layers. Pass immutable
 * inputs containing every filter and policy dimension. Only cache materialized
 * data. A positive TTL permits stale grants until expiry or invalidation.
 */
export const makeQueryCache = <Input, A, E, R>(
  lookup: (input: Input) => Effect.Effect<A, E, R>,
  options: { readonly capacity: number; readonly timeToLive?: Duration.Input },
) =>
  Effect.gen(function* () {
    const { capacity } = options;
    const ttl = yield* queryCacheTTL(options);
    type Key = { owner: Effect.Success<typeof queryOwner>; input: Input };
    // Never evict active work under result-cache pressure. Effect removes the
    // entry on completion or when the last waiting request disconnects.
    const pending = yield* makePending(({ input }: Key) => lookup(input));
    const results = yield* Cache.makeWith(
      (key: Key) => Cache.get(pending, key),
      {
        capacity,
        requireServicesAt: "lookup",
        timeToLive: (exit) => (Exit.isSuccess(exit) ? ttl : 0),
      },
    );

    const get = (input: Input, request?: { readonly refresh: boolean }) =>
      Effect.gen(function* () {
        const key = { owner: yield* queryOwner, input };
        if (Duration.isZero(ttl)) return yield* Cache.get(pending, key);
        // Refresh replaces a completed value but joins an existing lookup.
        if (
          request?.refresh &&
          Option.isSome(yield* Cache.getSuccess(results, key))
        )
          yield* Cache.invalidate(results, key);
        return yield* Cache.get(results, key);
      });
    const invalidate = (input: Input) =>
      Effect.flatMap(queryOwner, (owner) => {
        const key = { owner, input };
        return Cache.invalidate(pending, key).pipe(
          Effect.andThen(Cache.invalidate(results, key)),
        );
      });
    const invalidateAll = Cache.invalidateAll(pending).pipe(
      Effect.andThen(Cache.invalidateAll(results)),
    );
    return { get, invalidate, invalidateAll };
  }).pipe(Effect.updateContext<never, never>(() => Context.empty()));
