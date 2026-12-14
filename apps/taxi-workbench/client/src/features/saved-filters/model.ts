import { Option, Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import * as Browser from "./browser-model";
import { writes } from "./workflow";

export const Model = Schema.Struct({
  browser: Browser.Model,
  writes: writes.Model,
  selection: Schema.Option(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      filters: Filters,
    }),
  ),
  notice: Schema.String,
});

export type Model = typeof Model.Type;

export const init = (): Model => ({
  browser: Browser.init(),
  writes: writes.init(),
  selection: Option.none(),
  notice: "",
});
