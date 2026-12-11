import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import { clientRequests } from "../../lib/api-client";
import { result } from "../../lib/command-result";
import { Message as M } from "./messages";
import { RecentIds } from "./browser-model";
import { rememberRecent } from "./picker";

export const recentStorageKey = "taxi.recent-user-views";
function readRecentIds(fallback: readonly string[]) {
  try {
    return [
      ...new Set(
        Schema.decodeUnknownSync(Schema.fromJsonString(RecentIds))(
          localStorage.getItem(recentStorageKey) ?? JSON.stringify(fallback),
        ),
      ),
    ];
  } catch {
    return fallback;
  }
}
function writeRecentIds(ids: readonly string[]) {
  try {
    localStorage.setItem(recentStorageKey, JSON.stringify(ids));
  } catch {
    return;
  }
}
export const PersistRecentSavedViews = Command.make(
  "PersistRecentSavedViews",
  { args: { ids: RecentIds } },
  ({ ids }) =>
    Effect.sync(() => {
      writeRecentIds(ids);
      return M.CompletedPersistRecentSavedViews();
    }),
);
export const RememberRecentSavedView = Command.make(
  "RememberRecentSavedView",
  { args: { id: SavedView.fields.id, fallback: RecentIds } },
  ({ id, fallback }) =>
    Effect.sync(() => {
      writeRecentIds(rememberRecent(readRecentIds(fallback), id));
      return M.CompletedRememberRecentSavedView();
    }),
);
export const FocusSavedView = Command.make(
  "FocusSavedView",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.callback<void>((resume) => {
      // Wait for a closing dialog to release the picker's inert state.
      const frame = requestAnimationFrame(() => {
        document.getElementById(id)?.focus();
        resume(Effect.void);
      });
      return Effect.sync(() => cancelAnimationFrame(frame));
    }).pipe(Effect.as(M.CompletedFocusSavedViewSearch())),
);
export class LoadSavedViewShortcuts extends Command.Service<LoadSavedViewShortcuts>()(
  "LoadSavedViewShortcuts",
  {
    args: {
      version: Schema.Number,
      fallback: RecentIds,
      removedId: Schema.NullOr(SavedView.fields.id),
    },
    success: M.cases.LoadedSavedViewShortcuts,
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
                page: request((client) =>
                  client.savedViews.list({ query: {} }),
                ),
                recents: ids.length
                  ? request((client) =>
                      client.savedViews.list({ query: { ids } }),
                    ).pipe(Effect.map((page) => page.rows))
                  : Effect.succeed([]),
              }).pipe(
                Effect.map(({ page, recents }) => ({
                  rows: page.rows,
                  recents,
                })),
              ),
            );
            return M.LoadedSavedViewShortcuts({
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
