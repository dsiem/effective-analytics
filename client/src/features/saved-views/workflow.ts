import { Filters } from "@dsiem/taxi-contracts/filters";
import {
  findingSearchQuery,
  createFindingWrites,
  findingsClient,
} from "@dsiem/workbench-ui/findings";
import { Effect } from "effect";
import { ApiClient } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Notice } from "../../lib/request-state";

const operations = findingsClient(
  Effect.map(ApiClient, (client) => client.savedViews),
  { onError: failure, timeout: "2 minutes" },
);
const name = "SavedViews";
export const search = findingSearchQuery({
  name: `${name}/List`,
  filters: Filters,
  error: Notice,
  list: operations.list,
});
export const writes = createFindingWrites({
  ...operations,
  name,
  filters: Filters,
  error: Notice,
  newFinding: { input: Filters, filters: Effect.succeed },
});

export type SavedViewServices =
  | import("effect/Layer").Success<typeof writes.layer>
  | import("./commands").LoadSavedViewShortcuts
  | import("@effect/ui").Query.Cache;
export type FindingResults =
  import("effect/reactivity/AsyncResult").AsyncResult<
    import("@effect/ui").Component.InfiniteData<typeof search.query>,
    typeof Notice.Type
  >;
