import { View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
export const render = (view: (h: Html.H<never>) => View.Content<never>) =>
  Html.component({ name: "Fixture", model: Schema.Null, message: Schema.Never })
    .make({ init: () => null, update: ($) => $.model, view })
    .view(null, {});

export function elements<M>(view: View.Content<M>): View.Element<M>[] {
  const node = View.toNode(view);
  return node._tag === "Element"
    ? [node, ...node.children.flatMap((child) => elements(child))]
    : [];
}
