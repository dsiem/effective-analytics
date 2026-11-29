import { selectedRecord } from "./selected-record.js";
import { Command, Component, Query } from "@effect/ui";
import { Effect, Schema } from "effect";

/** Bind a detail read to the caller's current selection. */
export function recordDetail<
  const Name extends string,
  Row,
  Detail,
  E,
  R,
>(options: {
  readonly name: Name;
  readonly row: Schema.Codec<Row>;
  readonly detail: Schema.Codec<Detail>;
  readonly error: Schema.Codec<E>;
  readonly inspect: (row: Row) => Effect.Effect<Detail, E, R>;
}) {
  const name = `@dsiem/workbench-ui/RecordDetail/${options.name}` as const;
  const args = { row: options.row };
  const DetailQuery = Query.Service<{ readonly recordDetail: typeof name }>()(
    name,
    {
      args,
      success: options.detail,
      error: options.error,
      staleTime: 0,
    },
  );
  const refresh = Command.make(`${name}/Refresh`, { args }, ({ row }) =>
    DetailQuery.invalidate({ row }).pipe(Effect.as(Component.noop)),
  );
  return {
    query: <Context>(select: (ctx: Context) => Row | undefined) =>
      ({
        query: DetailQuery,
        ...selectedRecord(select),
      }) as const,
    refresh: (row: Row) => refresh.make({ row }),
    layer: DetailQuery.toLayer(
      Effect.map(
        Effect.context<R>(),
        (context) =>
          ({ row }) =>
            options.inspect(row).pipe(Effect.provideContext(context)),
      ),
    ),
  };
}
