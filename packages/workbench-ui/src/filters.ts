import { button } from "./frame/button.js";
import type { Child, H } from "./primitives.js";
export { CalendarRange, dateField } from "./date-field.js";
export { field } from "./field.js";

export function filterPanel<Message>(
  h: H<Message>,
  options: {
    readonly label: string;
    readonly toolbar?: readonly Child<Message>[];
    readonly fields: ReadonlyArray<Child<Message>>;
    readonly onApply: Message;
    readonly onReset?: Message;
    readonly hasChanges: boolean;
    readonly appliedSummary?: Child<Message>;
    readonly error?: string;
    readonly notice?: string;
  },
) {
  return h.form
    .attr("aria-label", options.label)
    .class("filter-bar")
    .on("submit", options.onApply, { preventDefault: true })
    .children(
      h.div.class("filter-controls").children(
        h.div.class("filter-fields").children(...options.fields),
        h.div.class("filter-actions").children(
          button(h, {
            type: "submit",
            label: "Apply",
            variant: "primary",
            disabled: !options.hasChanges,
          }),
          ...(options.onReset === undefined
            ? []
            : [
                button(h, {
                  label: "Reset",
                  variant: "ghost",
                  onClick: options.onReset,
                }),
              ]),
        ),
      ),
      ...(options.toolbar?.length
        ? [h.div.class("filter-toolbar").children(...options.toolbar)]
        : []),
      ...(options.error
        ? [
            h.p
              .attr("role", "alert")
              .class("filter-error")
              .children(options.error),
          ]
        : []),
      ...(options.hasChanges
        ? [
            h.div
              .class("filter-pending")
              .attr("role", "status")
              .children(
                h.span.children("Unapplied changes"),
                ...(options.appliedSummary
                  ? [
                      h.div
                        .class("filter-applied")
                        .children(
                          h.span.children("Showing:"),
                          options.appliedSummary,
                        ),
                    ]
                  : []),
              ),
          ]
        : options.notice
          ? [
              h.p
                .attr("role", "status")
                .class("filter-notice")
                .children(options.notice),
            ]
          : []),
    );
}
