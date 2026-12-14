import { Command, Component, Query } from "effect/ui";
import {
  SavedFilterCursor,
  savedFilterSchemas,
} from "@effective-analytics/workbench-core/contracts";
import { Effect, Option, Schema } from "effect";
import type { Operations } from "./client.js";

export interface SearchService<Name extends string> {
  readonly queryName: Name;
}
export function makeSearch<F, E, R, const Name extends string>(
  options: Pick<Operations<F, E, R>, "list"> & {
    readonly name: Name;
    readonly filters: Schema.Codec<F>;
    readonly error: Schema.Codec<E>;
  },
) {
  const { SavedFiltersPage, SavedFilter } = savedFilterSchemas(options.filters);
  const name =
    `@effective-analytics/workbench-ui/SavedFilters/${options.name}/Search` as const;
  const Search = Query.InfiniteService<SearchService<typeof name>>()(name, {
    args: { q: Schema.String },
    page: SavedFiltersPage,
    items: (page): readonly (typeof SavedFilter.Type)[] => page.rows,
    key: (row) => row.id,
    cursor: SavedFilterCursor,
    next: (page) => Option.fromNullishOr(page.nextCursor),
    error: options.error,
    staleTime: 0,
  });
  const layer = Search.toLayer(({ q }, cursor) =>
    Effect.scoped(
      options.list({
        ...(q ? { q } : {}),
        ...(Option.isSome(cursor) ? { cursor: cursor.value } : {}),
      }),
    ),
  );
  const refresh = Command.make(
    `@effective-analytics/workbench-ui/SavedFilters/${options.name}/Refresh`,
    {},
    () => Search.invalidate().pipe(Effect.as(Component.noop)),
  );
  return { query: Search, layer, refresh };
}
