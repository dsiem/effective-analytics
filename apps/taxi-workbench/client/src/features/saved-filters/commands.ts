import { Effect, Schema } from "effect";
import { Command, Component } from "effect/ui";
import { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import { clientRequests } from "../../lib/api-client";
import { result } from "../../lib/command-result";
import { Message as M } from "./messages";
import { RecentIds } from "./browser-model";
import { rememberRecent } from "./picker";

export const recentStorageKey = "taxi.recent-user-filters";
const decodeRecentIds = Schema.decodeSync(Schema.fromJsonString(RecentIds));
function readRecentIds(fallback: readonly string[]) {
  try {
    const stored = localStorage.getItem(recentStorageKey);
    return [...new Set(stored === null ? fallback : decodeRecentIds(stored))];
  } catch {
    return fallback;
  }
}
function writeRecentIds(ids: readonly string[]) {
  try {
    localStorage.setItem(recentStorageKey, JSON.stringify(ids));
  } catch {
    // The in-memory shortcuts still work when storage is unavailable.
  }
}
export const PersistRecentSavedFilters = Command.make(
  "PersistRecentSavedFilters",
  { args: { ids: RecentIds } },
  ({ ids }) =>
    Effect.sync(() => {
      writeRecentIds(ids);
      return Component.noop;
    }),
);
export const RememberRecentSavedFilter = Command.make(
  "RememberRecentSavedFilter",
  { args: { id: SavedFilter.fields.id, fallback: RecentIds } },
  ({ id, fallback }) =>
    Effect.sync(() => {
      writeRecentIds(rememberRecent(readRecentIds(fallback), id));
      return Component.noop;
    }),
);
export const FocusSavedFilter = Command.make(
  "FocusSavedFilter",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.callback<void>((resume) => {
      // Wait for a closing dialog to release the picker's inert state.
      const frame = requestAnimationFrame(() => {
        document.getElementById(id)?.focus();
        resume(Effect.void);
      });
      return Effect.sync(() => cancelAnimationFrame(frame));
    }).pipe(Effect.as(Component.noop)),
);
export class LoadSavedFilterShortcuts extends Command.Service<LoadSavedFilterShortcuts>()(
  "LoadSavedFilterShortcuts",
  {
    args: {
      version: Schema.Number,
      fallback: RecentIds,
      removedId: Schema.NullOr(SavedFilter.fields.id),
    },
    success: M.cases.LoadedSavedFilterShortcuts,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ version, fallback, removedId }) =>
          Effect.gen(function* () {
            const ids = yield* Effect.sync(() => {
              const ids = readRecentIds(fallback).filter(
                (id) => id !== removedId,
              );
              if (removedId) writeRecentIds(ids);
              return ids;
            });
            const loaded = yield* result(
              Effect.all({
                rows: request((client) =>
                  client.savedFilters.list({ query: {} }),
                ).pipe(Effect.map((page) => page.rows)),
                recents: ids.length
                  ? request((client) =>
                      client.savedFilters.list({ query: { ids } }),
                    ).pipe(Effect.map((page) => page.rows))
                  : Effect.succeed([]),
              }),
            );
            return M.LoadedSavedFilterShortcuts({
              version,
              result: loaded,
              recentIds:
                loaded._tag === "Success"
                  ? ids.filter((id) =>
                      loaded.success.recents.some((row) => row.id === id),
                    )
                  : ids,
            });
          }),
    ),
  );
}
