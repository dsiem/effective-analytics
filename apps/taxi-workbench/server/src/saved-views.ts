import { Context, Effect, Layer } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import type {
  SavedViewInput,
  SavedViewPin,
  SavedViewSearch,
} from "@effective-analytics/taxi-contracts/saved-views";
import type { SqlClient } from "effect/sql/SqlClient";
import { Lakebase } from "./lakebase.js";
import * as SavedViewStore from "@effective-analytics/workbench-core/saved-views";

import { taxiSavedViewTable } from "./lakebase-schema.js";
const makeSavedViews = (sql: SqlClient) =>
  SavedViewStore.make(sql, {
    table: taxiSavedViewTable,
    filters: Filters,
    searchFields: ["from", "to", "zip"],
  });

const makeSavedViewsService = (database: typeof Lakebase.Service) => ({
  list: (
    search: SavedViewSearch,
    viewer: SavedViewStore.SavedViewViewer | null = null,
  ) => database.use((sql) => makeSavedViews(sql).list(search, viewer)),
  save: (
    input: SavedViewInput,
    viewer: SavedViewStore.SavedViewViewer | null,
  ) => database.use((sql) => makeSavedViews(sql).save(input, viewer)),
  pin: (
    id: string,
    input: SavedViewPin,
    viewer: SavedViewStore.SavedViewViewer | null = null,
  ) => database.use((sql) => makeSavedViews(sql).pin(id, input, viewer)),
  remove: (
    id: string,
    version: number,
    viewer: SavedViewStore.SavedViewViewer | null = null,
  ) => database.use((sql) => makeSavedViews(sql).remove(id, version, viewer)),
});

export class SavedViews extends Context.Service<
  SavedViews,
  ReturnType<typeof makeSavedViewsService>
>()("app/SavedViews") {
  static readonly layer = Layer.effect(
    SavedViews,
    Effect.map(Lakebase, makeSavedViewsService),
  );
}
