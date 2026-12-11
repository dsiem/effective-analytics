import type { Html } from "effect/ui/html";
import type { GenieContext } from "@effective-analytics/taxi-contracts/genie";
import { icon } from "@effective-analytics/ui-controls";
import { button } from "../ui/primitives";

export const ask = <Message>(
  h: Html.H<Message>,
  onOpen: (context: GenieContext | null, question: string | null) => Message,
  label = "Ask Genie",
  context: GenieContext | null = null,
  question: string | null = null,
) =>
  button(h, {
    label: icon(h, "sparkles"),
    variant: "ghost",
    size: "icon",
    onClick: onOpen(context, question),
  })
    .attr("aria-label", label)
    .attr("title", label);
