import { Cache, Cause, Effect, Exit, Option } from "effect";

/** A replayable page source. A continuation may be run in a later request. */
export interface SourcePage<Row, E, R = never> {
  readonly rows: readonly Row[];
  readonly truncated: boolean;
  readonly next: Effect.Effect<SourcePage<Row, E, R>, E, R> | null;
}

export interface PreviewPage<Row> {
  readonly rows: readonly Row[];
  readonly nextCursor: string | null;
  readonly hasMoreMatches: boolean;
}

export const make = <
  Search,
  Row,
  Body,
  SourceError,
  EncodingError,
  CursorError,
  ConsistencyError,
  SourceR = never,
  EncodingR = never,
  OwnerError = never,
  OwnerR = never,
>({
  start,
  encodePage,
  cacheable,
  invalidCursor,
  inconsistentPage,
  owner,
}: {
  readonly start: (
    search: Search,
  ) => Effect.Effect<
    SourcePage<Row, SourceError, SourceR>,
    SourceError,
    SourceR
  >;
  readonly encodePage: (
    page: PreviewPage<Row>,
  ) => Effect.Effect<Body, EncodingError, EncodingR>;
  readonly cacheable: (search: Search) => boolean;
  /** A user-bound source bypasses shared result caches and permits only its owner to follow cursors. */
  readonly owner?: Effect.Effect<string, OwnerError, OwnerR>;
  readonly invalidCursor: () => CursorError;
  readonly inconsistentPage: () => ConsistencyError;
}) =>
  Effect.gen(function* () {
    type ReadError = SourceError | EncodingError | ConsistencyError;

    type Read = Effect.Effect<Body, ReadError, SourceR | EncodingR>;
    type Page = SourcePage<Row, SourceError, SourceR>;
    type Session = {
      readonly owner: string | undefined;
      readonly search: Search;
      readonly reads: ReadonlyMap<number, Read>;
    };
    const sessions = yield* Cache.make<string, Session, CursorError>({
      lookup: () => Effect.fail(invalidCursor()),
      capacity: 256,
      timeToLive: "15 minutes",
    });
    const load = (search: Search, cacheChunks: boolean) =>
      Effect.gen(function* () {
        const first = yield* start(search);
        const hasMoreMatches = first.truncated;
        if (first.next === null)
          return {
            body: yield* encodePage({
              rows: first.rows,
              nextCursor: null,
              hasMoreMatches,
            }),
          };

        const id = crypto.randomUUID();
        const reads = new Map<number, Read>();
        function encodeRead(
          index: number,
          read: Effect.Effect<Page, SourceError, SourceR>,
        ): Read {
          let observed: { size: number; hasNext: boolean } | undefined;
          return Effect.gen(function* () {
            const page = yield* read;
            const hasNext = page.next !== null;
            const nextIndex = index + 1;
            const body = yield* encodePage({
              rows: page.rows,
              nextCursor: hasNext ? `${id}.${nextIndex}` : null,
              hasMoreMatches,
            });
            // Publish after encoding. Concurrent replays must agree with the first publication.
            if (observed) {
              if (
                observed.hasNext !== hasNext ||
                observed.size !== page.rows.length
              )
                return yield* Effect.fail(inconsistentPage());
            } else {
              observed = { size: page.rows.length, hasNext };
              if (page.next !== null)
                reads.set(nextIndex, encodeRead(nextIndex, page.next));
            }
            return body;
          });
        }
        const body = yield* encodePage({
          rows: first.rows,
          nextCursor: `${id}.1`,
          hasMoreMatches,
        });
        reads.set(1, encodeRead(1, first.next));
        // Each issued page has one stable read. Cached bytes expire independently of the cursor registry.
        const chunks = cacheChunks
          ? yield* Cache.makeWith((read: Read) => read, {
              capacity: Infinity,
              requireServicesAt: "lookup",
              timeToLive: (exit) => (Exit.isSuccess(exit) ? "60 seconds" : 0),
            })
          : undefined;
        return {
          body,
          continuation: { id, session: { search, reads }, chunks },
        };
      });
    const previews = yield* Cache.makeWith(
      (search: Search) => load(search, true),
      {
        capacity: 2,
        requireServicesAt: "lookup",
        timeToLive: (exit) => (Exit.isSuccess(exit) ? "60 seconds" : 0),
      },
    );
    const open = (search: Search) =>
      Effect.gen(function* () {
        const requestOwner = owner ? yield* owner : undefined;
        const { body, continuation } = yield* requestOwner === undefined &&
        cacheable(search)
          ? Cache.get(previews, search)
          : load(search, false);
        if (continuation)
          yield* Cache.set(sessions, continuation.id, {
            ...continuation.session,
            owner: requestOwner,
          });
        return body;
      });

    const page = (cursor: string) =>
      Effect.gen(function* () {
        const requestOwner = owner ? yield* owner : undefined;
        const match = /^([\da-f-]{36})\.([1-9]\d{0,9})$/.exec(cursor);
        if (!match?.[1]) return yield* Effect.fail(invalidCursor());
        const id = match[1];
        const index = Number(match[2]);
        const session = Option.getOrUndefined(
          yield* Cache.getSuccess(sessions, id),
        );
        const read = session?.reads.get(index);
        if (!session || !read || session.owner !== requestOwner)
          return yield* Effect.fail(invalidCursor());
        if (requestOwner !== undefined) return yield* read;
        const { search } = session;
        const cached = yield* Cache.getSuccess(previews, search);
        const continuation = Option.getOrUndefined(cached)?.continuation;
        return yield* (
          continuation?.id === id && continuation.chunks
            ? Cache.get(continuation.chunks, read)
            : read
        ).pipe(
          Effect.tapCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Cache.invalidateWhen(
                  previews,
                  search,
                  (entry) => entry.continuation?.id === id,
                ),
          ),
        );
      });
    return { open, page };
  });
