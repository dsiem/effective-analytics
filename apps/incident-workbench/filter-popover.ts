import { Popover } from "effect/ui/kit";
import type { Child, H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Msg } from "./model";

export function filterPopover(
  h: H<Msg>,
  {
    id,
    title,
    open,
    count,
    onOpenChange,
    fields,
    summary,
    reset,
    kind = "filters",
  }: {
    id: string;
    title: string;
    open: boolean;
    count: number;
    onOpenChange: (open: boolean) => Msg;
    fields: () => Child<Msg>[];
    summary: string;
    reset: { message: Msg; disabled: boolean; title: string };
    kind?: "filters" | "time";
  },
) {
  const time = kind === "time";
  const label = time ? "Time windows" : "Filters";
  return Popover(h, {
    key: id,
    props: {
      open,
      align: "start",
      sideOffset: 6,
      collisionPadding: 10,
      positionMethod: "fixed",
    },
    onEmit: {
      RequestedOpen: () => onOpenChange(true),
      RequestedClose: () => onOpenChange(false),
      Settled: () => undefined,
    },
    view: (popup) =>
      h.div.children(
        popup
          .trigger({
            element: h.button.class(
              "wb-btn wb-btn-outline wb-btn-default iw-filter-trigger",
            ),
          })
          .children(
            icon(h, time ? "calendar-days" : "filter"),
            count ? label + " (" + count + ")" : label,
          ),
        popup.portal(h.div)?.children(
          popup.positioner(h.div).children(
            popup
              .popup(
                h.div.class(
                  "wb-action-menu",
                  "iw-filters",
                  time && "ip-time-popup",
                ),
              )
              .children(
                h.div
                  .class("iw-filter-heading")
                  .children(
                    popup.title(h.h2).children(title),
                    popup
                      .close(
                        h.button
                          .class("wb-btn wb-btn-ghost wb-btn-icon")
                          .attr(
                            "aria-label",
                            time ? "Close time windows" : "Close filters",
                          ),
                      )
                      .children(icon(h, "x")),
                  ),
                ...fields(),
                h.div.class("iw-filter-footer").children(
                  h.span.attr("role", "status").children(summary),
                  button(h, {
                    label: time ? "Reset windows" : "Reset",
                    variant: "ghost",
                    size: "small",
                    disabled: reset.disabled,
                    onClick: reset.message,
                  }).attr("title", reset.title),
                ),
              ),
          ),
        ),
      ),
  });
}

export function filterChip(h: H<Msg>, label: string, remove: Msg) {
  return button(h, {
    className: "iw-filter-chip",
    size: "small",
    label: h.span.class("iw-line").children(label, icon(h, "x")),
    onClick: remove,
  }).attr("aria-label", "Remove " + label);
}
