import { Effect } from "effect";

/** A bounded result page. Running the same next Effect rereads the same position. */
export interface ResultPage<A, E = never, R = never> {
  readonly rows: readonly A[];
  readonly truncated: boolean;
  readonly next: Read<A, E, R> | null;
}

export type Read<A, E = never, R = never> = Effect.Effect<
  ResultPage<A, E, R>,
  E,
  R
>;

/** Transform each row in order, fetching subsequent pages only when requested. */
export function mapRowsEffect<A, E, R, B, E2, R2>(
  read: Read<A, E, R>,
  f: (row: A) => Effect.Effect<B, E2, R2>,
): Read<B, E | E2, R | R2> {
  return Effect.flatMap(read, ({ rows, truncated, next }) =>
    Effect.map(Effect.forEach(rows, f), (mapped) => ({
      rows: mapped,
      truncated,
      next: next === null ? null : mapRowsEffect(next, f),
    })),
  );
}

/** Apply a policy such as admission or error translation to every page read. */
export function withRead<A, E, R, E2, R2>(
  read: Read<A, E, R>,
  wrap: <T>(read: Effect.Effect<T, E, R>) => Effect.Effect<T, E2, R2>,
): Read<A, E2, R2> {
  return Effect.map(
    Effect.suspend(() => wrap(read)),
    ({ rows, truncated, next }) => ({
      rows,
      truncated,
      next: next === null ? null : withRead(next, wrap),
    }),
  );
}
