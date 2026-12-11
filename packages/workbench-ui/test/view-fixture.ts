import { Schema } from "effect";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlScene } from "effect/ui/html/testing";

// These tests inspect markup. The chart hover mount needs a browser DOM.
export const viewScene = (view: (h: Html.H<never>) => View.Content<never>) =>
  HtmlScene.start(
    Html.component({
      name: "Fixture",
      model: Schema.Null,
      message: Schema.Never,
    }).make({ init: () => null, update: ($) => $.model, view }),
    {},
  );
