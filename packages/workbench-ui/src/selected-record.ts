/** A change of selection starts a fresh read and drops the previous record. */
export function selectedRecord<Context, Row>(
  select: (ctx: Context) => Row | undefined,
) {
  return {
    args: (ctx: Context) => {
      const row = select(ctx);
      return row === undefined ? undefined : { row };
    },
    restore: false,
    dropPrevious: true,
  } as const;
}
