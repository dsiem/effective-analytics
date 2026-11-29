import type { H as HtmlBuilder } from "../primitives.js";

export function findingFields<M>(
  h: HtmlBuilder<M>,
  options: {
    readonly id: string;
    readonly title: string;
    readonly body: string;
    readonly readOnly: boolean;
    readonly onChange: (field: "title" | "body", value: string) => M;
    readonly autoFocusTitle?: boolean;
    readonly titleLabel?: string;
    readonly bodyLabel?: string;
    readonly titlePlaceholder?: string;
    readonly bodyPlaceholder?: string;
  },
) {
  const titleId = `${options.id}-title`;
  const bodyId = `${options.id}-body`;
  return [
    h.div.class("field").children(
      h.label
        .attr("for", titleId)
        .class("field-label")
        .children(options.titleLabel ?? "Title"),
      h.input
        .id(titleId)
        .attr("autofocus", options.autoFocusTitle ? "" : undefined)
        .attr("type", "text")
        .class("input")
        .attr("required", "")
        .attr("maxlength", "160")
        .value(options.title)
        .attr("readonly", options.readOnly ? "" : undefined)
        .attr("placeholder", options.titlePlaceholder)
        .on("input", ({ value }) => options.onChange("title", value)),
    ),
    h.div.children(
      h.label
        .attr("for", bodyId)
        .class("field-label")
        .children(options.bodyLabel ?? "Finding"),
      h.textarea
        .id(bodyId)
        .class("input mt-2 min-h-28")
        .attr("maxlength", "10000")
        .value(options.body)
        .attr("readonly", options.readOnly ? "" : undefined)
        .attr("placeholder", options.bodyPlaceholder)
        .on("input", ({ value }) => options.onChange("body", value)),
    ),
  ];
}
