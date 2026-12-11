import { Popover } from "effect/ui/kit";
import type { Html } from "effect/ui/html";
import { icon } from "@effective-analytics/ui-controls";
import { button, type Child, type H } from "./primitives";

export function viewPicker<M>(
  h: H<M>,
  options: {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => M;
    readonly label: string;
    readonly triggerLabel: string;
    readonly children: (
      focus: (
        input: Html.H<M>["input"],
      ) => ReturnType<Html.H<M>["input"]["attr"]>,
    ) => Child<M>[];
  },
) {
  return Popover(h, {
    key: "saved-views-picker",
    props: {
      open: options.open,
      positionMethod: "fixed",
      collisionBoundary: { id: "root" },
      collisionPadding: 12,
      collisionAvoidance: { side: "shift" },
      align: "start",
      sideOffset: 8,
    },
    onEmit: {
      RequestedOpen: () => options.onOpenChange(true),
      RequestedClose: () => options.onOpenChange(false),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.div.class("view-picker").children(
        popover
          .trigger({
            element: popover
              .finalFocus(h.button)
              .class("wb-btn view-picker-trigger")
              .attr("title", `${options.label} · ${options.triggerLabel}`)
              .attr("aria-label", options.label),
          })
          .children(
            icon(h, "book-open"),
            h.span.class("truncate").children(options.triggerLabel),
            icon(h, "chevron-down"),
          ),
        popover
          .portal(h.div)
          ?.children(
            popover
              .positioner(h.div)
              .children(
                popover
                  .popup(
                    h.div
                      .class("view-picker-panel")
                      .attr("aria-label", options.label),
                  )
                  .children(
                    options.children((input) => popover.initialFocus(input)),
                  ),
              ),
          ),
      ),
  });
}

export function viewOption<M>(
  h: H<M>,
  options: {
    readonly title: string;
    readonly accessibleLabel: string;
    readonly byline?: Child<M>;
    readonly summary: Child<M>;
    readonly description?: string;
    readonly selected: boolean;
    readonly onSelect: M;
    readonly actions?: Child<M>[];
    readonly id?: string;
    readonly detail?: string;
    readonly onArrow?: (key: string) => M | undefined;
  },
) {
  let control = button(h, {
    label: h.span
      .class("view-option-content")
      .children(
        h.span
          .class("view-option-title")
          .children(
            h.span.children(options.title),
            options.selected &&
              h.span.class("view-option-applied").children("Applied"),
          ),
        options.byline,
        options.summary,
        options.description &&
          h.span.class("view-option-description").children(options.description),
      ),
    onClick: options.onSelect,
    variant: "ghost",
    className: "view-option-open",
  }).attrs({
    "aria-label": options.accessibleLabel,
    id: options.id,
    "aria-description": options.detail,
  });
  const onArrow = options.onArrow;
  if (onArrow)
    control = control.on("keydown", ({ key }) => onArrow(key), {
      preventDefault: true,
    });
  return h.div
    .class(`view-option ${options.selected ? "is-selected" : ""}`)
    .children(
      control,
      options.actions &&
        h.div.class("view-option-actions").children(options.actions),
    );
}
