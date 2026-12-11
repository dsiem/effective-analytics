import type { Html } from "effect/ui/html";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import { dateLabel } from "../lib/format";
import { badge } from "../ui/primitives";
export const filterSummary = <Message>(h: Html.H<Message>, filters: Filters) =>
  h.div
    .class("flex flex-wrap gap-1.5")
    .children(
      badge(h, dateLabel(filters)),
      badge(h, filters.zip ? `Pickup ZIP ${filters.zip}` : "All pickup areas"),
    );
