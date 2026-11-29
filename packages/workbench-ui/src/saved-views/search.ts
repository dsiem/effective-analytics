import { Command, Component, Query } from "@effect/ui";
import {
  SavedViewCursor,
  savedViewSchemas,
} from "@dsiem/workbench-core/contracts";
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
  const { SavedViewsPage, SavedView } = savedViewSchemas(options.filters);
  const name = `@dsiem/workbench-ui/SavedViews/${options.name}/Search` as const;
  const Search = Query.InfiniteService<SearchService<typeof name>>()(name, {
    args: { q: Schema.String },
    page: SavedViewsPage,
    items: (page): readonly (typeof SavedView.Type)[] => page.rows,
    key: (row) => row.id,
    cursor: SavedViewCursor,
    next: (page) => Option.fromNullishOr(page.nextCursor),
    error: options.error,
    staleTime: 0,
  });
  const layer = Search.toLayer(
    Effect.map(
      Effect.context<R>(),
      (environment) =>
        ({ q }, cursor) =>
          options
            .list({
              ...(q ? { q } : {}),
              ...(Option.isSome(cursor) ? { cursor: cursor.value } : {}),
            })
            .pipe(Effect.provide(environment)),
    ),
  );
  const refresh = Command.make(
    `@dsiem/workbench-ui/SavedViews/${options.name}/Refresh`,
    {},
    () => Search.invalidate().pipe(Effect.as(Component.noop)),
  );
  return { query: Search, layer, refresh };
}
