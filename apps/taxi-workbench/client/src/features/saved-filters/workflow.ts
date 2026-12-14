import { Filters } from "@effective-analytics/taxi-contracts/filters";
import * as SavedFilters from "@effective-analytics/workbench-ui/saved-filters";
import { Effect } from "effect";
import { ApiClient } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Notice } from "../../lib/request-state";

const { list, ...mutations } = SavedFilters.fromHttpClient(
  Effect.map(ApiClient, (client) => client.savedFilters),
  { onError: failure, timeout: "2 minutes" },
);
const workflow = { name: "Taxi", filters: Filters, error: Notice } as const;
export const search = SavedFilters.makeSearch({
  ...workflow,
  list,
});
export const writes = SavedFilters.makeWrites({
  ...mutations,
  ...workflow,
  newDraft: { input: Filters, filters: Effect.succeed },
});

export type SavedFilterServices =
  | import("effect/Layer").Success<typeof writes.layer>
  | import("./commands").LoadSavedFilterShortcuts
  | import("effect/ui").Query.Cache;
export type SavedFilterResults =
  import("effect/reactivity/AsyncResult").AsyncResult<
    import("effect/ui").Component.InfiniteData<typeof search.query>,
    typeof Notice.Type
  >;
