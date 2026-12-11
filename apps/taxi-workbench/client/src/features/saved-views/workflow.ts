import { Filters } from "@effective-analytics/taxi-contracts/filters";
import * as SavedViews from "@effective-analytics/workbench-ui/saved-views";
import { Effect } from "effect";
import { ApiClient } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Notice } from "../../lib/request-state";

const operations = SavedViews.fromHttpClient(
  Effect.map(ApiClient, (client) => client.savedViews),
  { onError: failure, timeout: "2 minutes" },
);
const name = "Taxi";
export const search = SavedViews.makeSearch({
  name,
  filters: Filters,
  error: Notice,
  list: operations.list,
});
export const writes = SavedViews.makeWrites({
  ...operations,
  name,
  filters: Filters,
  error: Notice,
  newDraft: { input: Filters, filters: Effect.succeed },
});

export type SavedViewServices =
  | import("effect/Layer").Success<typeof writes.layer>
  | import("./commands").LoadSavedViewShortcuts
  | import("effect/ui").Query.Cache;
export type SavedViewResults =
  import("effect/reactivity/AsyncResult").AsyncResult<
    import("effect/ui").Component.InfiniteData<typeof search.query>,
    typeof Notice.Type
  >;
