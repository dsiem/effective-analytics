import { Effect, Schema, type Duration, type Scope } from "effect";
import type {
  SavedFilterTarget,
  SavedFilterPin,
  SavedFilterPinPayload,
  SavedFilterSearch,
  savedFilterSchemas,
} from "@effective-analytics/workbench-core/contracts";

type Result<A> = Effect.Effect<A, unknown, Scope.Scope>;
type Saved<F> = ReturnType<typeof savedFilterSchemas<Schema.Codec<F>>>;

export interface Operations<F, E = string, R = never> {
  readonly list: (
    query: SavedFilterSearch,
  ) => Effect.Effect<Saved<F>["SavedFiltersPage"]["Type"], E, R>;
  readonly save: (
    draft: Saved<F>["SavedFilterInput"]["Type"],
  ) => Effect.Effect<Saved<F>["SavedFilter"]["Type"], E, R>;
  readonly pin: (intent: SavedFilterPin) => Effect.Effect<unknown, E, R>;
  readonly remove: (target: SavedFilterTarget) => Effect.Effect<unknown, E, R>;
}

interface SavedFiltersHttpClient<F> {
  readonly list: (request: {
    query: SavedFilterSearch;
  }) => Result<Saved<F>["SavedFiltersPage"]["Type"]>;
  readonly save: (request: {
    payload: Saved<F>["SavedFilterInput"]["Type"];
  }) => Result<Saved<F>["SavedFilter"]["Type"]>;
  readonly pin: (request: {
    params: { id: string };
    payload: SavedFilterPinPayload;
  }) => Result<unknown>;
  readonly remove: (request: {
    params: { id: string };
    query: { version: number };
  }) => Result<unknown>;
}

const apiFailure = Schema.is(
  Schema.Struct({
    error: Schema.Struct({ message: Schema.String }),
  }),
);

type FailurePolicy<E> = {
  readonly onError: (cause: unknown) => E;
  readonly timeout?: Duration.Input;
};

export function fromHttpClient<F, R = never>(
  client: Effect.Effect<SavedFiltersHttpClient<F>, unknown, R>,
): Operations<F, string, R>;
export function fromHttpClient<F, E, R = never>(
  client: Effect.Effect<SavedFiltersHttpClient<F>, unknown, R>,
  options: FailurePolicy<E>,
): Operations<F, E, R>;
export function fromHttpClient<F, E, R>(
  client: Effect.Effect<SavedFiltersHttpClient<F>, unknown, R>,
  options?: FailurePolicy<E>,
): Operations<F, E | string, R> {
  const onError: (cause: unknown) => E | string =
    options?.onError ??
    ((problem) =>
      apiFailure(problem)
        ? problem.error.message
        : "The saved filters request failed. Try again.");
  function request<A>(call: (api: SavedFiltersHttpClient<F>) => Result<A>) {
    return client.pipe(
      Effect.flatMap(call),
      Effect.scoped,
      Effect.timeout(options?.timeout ?? "30 seconds"),
      Effect.mapError(onError),
    );
  }
  return {
    list: (query: SavedFilterSearch) => request((api) => api.list({ query })),
    save: (payload: Saved<F>["SavedFilterInput"]["Type"]) =>
      request((api) => api.save({ payload })),
    pin: ({ id, version, pinned }: SavedFilterPin) =>
      request((api) =>
        api.pin({ params: { id }, payload: { pinned, version } }),
      ),
    remove: ({ id, version }: SavedFilterTarget) =>
      request((api) => api.remove({ params: { id }, query: { version } })),
  };
}
