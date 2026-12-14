import { Schema, Struct } from "effect";
import { Route, UiSchema } from "effect/ui";
import { initial, type Input } from "./report.js";

// Keep repeated values visible so an ambiguous link cannot silently select all.
export const field = Schema.optionalKey(
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
const search = { group: field };
export const AppRoute = Route.union({
  Overview: Route.make("/", { search }),
  Groups: Route.make("/groups", { search }),
  Rows: Route.make("/rows", { search }),
  // @workflow
  Request: Route.make("/request", { search }),
  Reviews: Route.make("/reviews", { search }),
  // @end
});
export type AppRoute = typeof AppRoute.Type;

// Carry only shared filters. A cursor or a detail ID belongs to one page.
export const sharedSearch = (route: AppRoute) =>
  Struct.pick(route.search, Struct.keys(search));

export const pages = {
  Overview: "Overview",
  Groups: "Groups",
  Rows: "Table",
  // @workflow
  Request: "New request",
  Reviews: "Reviews",
  // @end
} satisfies Partial<Record<AppRoute["_tag"], string>>;

export function pageName({ _tag }: AppRoute) {
  const labels: Partial<Record<AppRoute["_tag"], string>> = pages;
  return labels[_tag] ?? _tag;
}

export const Message = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  Select: { group: Schema.optionalKey(Schema.String) },
  Refresh: {},
});

export type Message = typeof Message.Type;

// Only server filters belong in the query key. The preview groups locally.
export function payloadFor({ search }: AppRoute): Input | undefined {
  const { group } = search;
  if (group !== undefined && (typeof group !== "string" || !group))
    return undefined;
  return initial;
}
