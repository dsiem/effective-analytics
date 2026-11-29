import { Input } from "@effect/ui-kit";
import type { InputElement } from "@effect/ui-kit/Input";
import type { H } from "./primitives.js";

export function field<Message>(
  h: H<Message>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly onInput: (value: string) => Message;
    readonly type?: string;
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly control?: (input: InputElement<Message>) => InputElement<Message>;
  },
) {
  const input = Input(h, {
    props: { value: options.value, disabled: options.disabled },
    onUpdate: ({ value }) => options.onInput(value),
  })
    .id(options.id)
    .class("input")
    .attr("type", options.type ?? "text")
    .attr("placeholder", options.placeholder);
  return h.div
    .class("field", options.className)
    .children(
      h.label
        .attr("for", options.id)
        .class("field-label")
        .children(options.label),
      options.control ? options.control(input) : input,
    );
}
