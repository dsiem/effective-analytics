import { Context, Effect, Layer } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import type {
  SavedFilterInput,
  SavedFilterPin,
  SavedFilterSearch,
} from "@effective-analytics/taxi-contracts/saved-filters";
import type { SqlClient } from "effect/sql/SqlClient";
import { Lakebase } from "./lakebase.js";
import * as SavedFilterStore from "@effective-analytics/workbench-core/saved-filters";

import { taxiSavedFilterTable } from "./lakebase-schema.js";
const makeSavedFilters = (sql: SqlClient) =>
  SavedFilterStore.make(sql, {
    table: taxiSavedFilterTable,
    filters: Filters,
    searchFields: ["from", "to", "zip"],
  });

const makeSavedFiltersService = (database: typeof Lakebase.Service) => ({
  list: (
    search: SavedFilterSearch,
    viewer: SavedFilterStore.SavedFilterViewer | null = null,
  ) => database.use((sql) => makeSavedFilters(sql).list(search, viewer)),
  save: (
    input: SavedFilterInput,
    viewer: SavedFilterStore.SavedFilterViewer | null,
  ) => database.use((sql) => makeSavedFilters(sql).save(input, viewer)),
  pin: (
    id: string,
    input: SavedFilterPin,
    viewer: SavedFilterStore.SavedFilterViewer | null = null,
  ) => database.use((sql) => makeSavedFilters(sql).pin(id, input, viewer)),
  remove: (
    id: string,
    version: number,
    viewer: SavedFilterStore.SavedFilterViewer | null = null,
  ) => database.use((sql) => makeSavedFilters(sql).remove(id, version, viewer)),
});

export class SavedFilters extends Context.Service<
  SavedFilters,
  ReturnType<typeof makeSavedFiltersService>
>()("app/SavedFilters") {
  static readonly layer = Layer.effect(
    SavedFilters,
    Effect.map(Lakebase, makeSavedFiltersService),
  );
}
