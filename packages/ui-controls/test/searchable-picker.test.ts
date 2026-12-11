import { test } from "node:test";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import {
  HtmlLocator,
  HtmlPlay,
  TestGlobalEvents,
} from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { searchablePicker, type PickerResults } from "../src/index.js";

const warehouses = [
  { value: "W1", label: "North" },
  { value: "W2", label: "South" },
];
const Option = Schema.Struct({ value: Schema.String, label: Schema.String });
const Message = UiSchema.TaggedEnum({
  Search: { query: Schema.String },
  Select: { item: Option },
});
const Form = Html.component({
  name: "WarehouseForm",
  model: Schema.Struct({ selected: Option, query: Schema.String }),
  message: Message,
}).make({
  init: () => ({ selected: warehouses[0]!, query: "" }),
  update: {
    Search: ($, { query }) => $.evolve({ query }),
    Select: ($, { item }) => $.evolve({ selected: item }),
  },
  view: (h, { selected, query }) => {
    const results: PickerResults =
      query === "loading"
        ? { kind: "loading" }
        : query === "error"
          ? { kind: "error", message: "Warehouse search unavailable." }
          : {
              kind: "ready",
              items: warehouses.filter((item) => item.value.includes(query)),
            };
    return searchablePicker(h, {
      id: "warehouse",
      label: "Warehouse",
      selected,
      query,
      results,
      onQueryChange: (query) => Message.Search({ query }),
      onSelect: (item) => Message.Select({ item }),
    });
  },
});

test("search reports remote states and commits only a picked warehouse", () =>
  Effect.gen(function* () {
    const page = yield* HtmlPlay.make(Form, {});
    const trigger = HtmlLocator.role("combobox", { name: "Warehouse" });
    const search = HtmlLocator.role("combobox", { name: "Search Warehouse" });
    const status = HtmlLocator.role("status");
    const south = HtmlLocator.role("option", { name: "South" });
    yield* page.click(trigger);
    yield* page.type(search, "loading");
    yield* page.expect(status).toHaveText("Loading options…");
    yield* page.expect(south).toBeAbsent();
    yield* page.type(search, "error");
    yield* page.expect(status).toHaveText("Warehouse search unavailable.");
    yield* page.type(search, "bad");
    yield* page.expect(status).toHaveText("No matching options.");
    yield* page.keydown(search, "Escape");
    yield* page.expect(trigger).toHaveText("North");
    yield* page.expect(trigger).toHaveAttribute("aria-expanded", "false");
    yield* page.click(trigger);
    yield* page.type(search, "W2");
    yield* page.expect(status).toHaveText("1 option available.");
    yield* page.keydown(search, "ArrowDown");
    yield* page.expect(search).toHaveAttribute("aria-activedescendant");
    yield* page.keydown(search, "Enter");
    yield* page.expect(trigger).toHaveText("South");
    yield* page.expect(trigger).toHaveAttribute("aria-expanded", "false");
  }).pipe(
    Effect.scoped,
    Effect.provide([
      TestHost.layer(),
      TestGlobalEvents.layer,
      Layer.succeed(Html.Host, { ...BrowserHost.htmlHost, focus: () => {} }),
    ]),
    Effect.runPromise,
  ));
