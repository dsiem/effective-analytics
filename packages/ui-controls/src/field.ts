import { Input, type InputElement } from "effect/ui/kit";
import { fieldFeedback, type FieldFeedback } from "./field-feedback.js";
import type { Child, H } from "./view.js";

export function field<Message>(
  h: H<Message>,
  options: FieldFeedback & {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly onInput: (value: string) => Message;
    readonly type?: string;
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly control?: (input: InputElement<Message>) => Child<Message>;
  },
) {
  const feedback = fieldFeedback(h, options.id, options);
  const input = Input(h, {
    props: { value: options.value, disabled: options.disabled },
    onUpdate: ({ value }) => options.onInput(value),
  })
    .id(options.id)
    .class("wb-input")
    .attr("type", options.type ?? "text")
    .attr("placeholder", options.placeholder)
    .attrs(feedback.attrs);
  return h.div
    .class("wb-field", options.className)
    .children(
      h.label
        .attr("for", options.id)
        .class("wb-field-label")
        .children(options.label),
      options.control ? options.control(input) : input,
      ...feedback.content,
    );
}
