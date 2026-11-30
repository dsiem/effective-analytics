import { Context, Effect, Layer } from "effect";
import { Filters } from "@dsiem/taxi-contracts/filters";
import type {
  SavedViewInput,
  SavedViewPin,
  SavedViewSearch,
} from "@dsiem/taxi-contracts/saved-views";
import type { SqlClient } from "effect/sql/SqlClient";
import { Settings } from "./settings.js";
import { Lakebase, type UseLakebase } from "./lakebase.js";
import * as SavedViewStore from "@dsiem/workbench-core/saved-views";

import { taxiSavedViewTable } from "./lakebase-schema.js";
const makeSavedViews = (sql: SqlClient) =>
  SavedViewStore.make(sql, {
    table: taxiSavedViewTable,
    filters: Filters,
    searchFields: ["from", "to", "zip"],
  });

const makeSavedViewsService = (use: UseLakebase) => ({
  list: (search: SavedViewSearch) =>
    use((sql) => makeSavedViews(sql).list(search)),
  save: (input: SavedViewInput) =>
    use((sql) => makeSavedViews(sql).save(input)),
  pin: (id: string, input: SavedViewPin) =>
    use((sql) => makeSavedViews(sql).pin(id, input)),
  remove: (id: string, version: number) =>
    use((sql) => makeSavedViews(sql).remove(id, version)),
});

export class SavedViews extends Context.Service<
  SavedViews,
  ReturnType<typeof makeSavedViewsService>
>()("app/SavedViews") {
  static readonly layer = Layer.effect(
    SavedViews,
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const { auth } = yield* Settings;
      return makeSavedViewsService(database(auth.savedViews));
    }),
  );
}
