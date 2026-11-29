import { Command, Component, Query } from "@effect/ui";
import {
  SavedViewCursor,
  savedViewSchemas,
} from "@dsiem/workbench-core/contracts";
import { Effect, Option, Schema } from "effect";
import type { FindingOperations } from "./client.js";

export interface FindingSearch<Name extends string> {
  readonly queryName: Name;
}
export function findingSearchQuery<F, E, R, const Name extends string>(
  options: Pick<FindingOperations<F, E, R>, "list"> & {
    readonly name: Name;
    readonly filters: Schema.Codec<F>;
    readonly error: Schema.Codec<E>;
  },
) {
  const { SavedViewsPage, SavedView } = savedViewSchemas(options.filters);
  const Findings = Query.InfiniteService<FindingSearch<Name>>()(options.name, {
    args: { q: Schema.String },
    page: SavedViewsPage,
    items: (page): readonly (typeof SavedView.Type)[] => page.rows,
    key: (row) => row.id,
    cursor: SavedViewCursor,
    next: (page) => Option.fromNullishOr(page.nextCursor),
    error: options.error,
    staleTime: 0,
  });
  const layer = Findings.toLayer(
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
  const refresh = Command.make(`${options.name}/Refresh`, {}, () =>
    Findings.invalidate().pipe(Effect.as(Component.noop)),
  );
  return { query: Findings, layer, refresh };
}
