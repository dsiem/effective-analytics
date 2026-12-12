import { isSqlError } from "effect/sql/SqlError";
import { Clock, Data, Effect, Semaphore } from "effect";
import { Report } from "@effective-analytics/query";
import { type Filters, type Range, type Row, maxGroups } from "./report.js";

class Busy extends Data.TaggedError("Busy") {}
class TooManyGroups extends Data.TaggedError("TooManyGroups") {}

class AccessDenied extends Data.TaggedError("AccessDenied")<{
  readonly reason: string;
}> {}
class InvalidReport extends Data.TaggedError("InvalidReport")<{
  readonly reason: string;
}> {}
class Unavailable extends Data.TaggedError("Unavailable")<{
  readonly reason: string;
}> {}

export type Reader = (
  filters: Filters,
) => Effect.Effect<
  { readonly rows: readonly Row[]; readonly readAt: number },
  Busy | TooManyGroups | Unavailable | InvalidReport | AccessDenied
>;

type ProviderError = { readonly _tag: string };

function reportFailure(error: ProviderError) {
  if (isSqlError(error)) {
    const reason = error.reason._tag;
    if (reason === "AuthorizationError" || reason === "AuthenticationError")
      return new AccessDenied({ reason });
    if (reason === "SqlSyntaxError") return new InvalidReport({ reason });
    return new Unavailable({ reason });
  }
  switch (error._tag) {
    case "CatalogError":
    case "PlanningError":
    case "ExecutionError":
      return new InvalidReport({ reason: error._tag });
    default:
      return new Unavailable({ reason: error._tag });
  }
}

export const makeReport = (
  prepare: Effect.Effect<
    (range: Range) => Effect.Effect<readonly Row[], ProviderError>,
    ProviderError
  >,
): Effect.Effect<Reader> =>
  Effect.gen(function* () {
    const slots = yield* Semaphore.make(4);
    const admit = <A>(operation: Effect.Effect<A, ProviderError>) =>
      operation.pipe(
        Effect.mapError(reportFailure),
        slots.withPermitsIfAvailable(1),
        Effect.flatMap(Effect.fromOption(() => new Busy())),
      );
    const prepareRead = Effect.gen(function* () {
      const all = yield* admit(prepare);
      return Effect.fn("orders.read")(function* (range: Range) {
        const rows = yield* admit(all(range));
        if (rows.length > maxGroups) return yield* new TooManyGroups();
        return { rows, readAt: yield* Clock.currentTimeMillis };
      });
    });
    const read = yield* Report.cached(prepareRead, {
      planTTL: "5 minutes",
      results: { capacity: 64, ttl: "60 seconds" },
    });

    return ({ from, to, status }: Filters) =>
      read({ from, to }).pipe(
        Effect.timeout("90 seconds"),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(new Unavailable({ reason: "Timeout" })),
        ),
        Effect.map(({ rows, readAt }) => ({
          readAt,
          rows:
            status === "all"
              ? rows
              : rows.filter((row) => row.status === status),
        })),
      );
  });
