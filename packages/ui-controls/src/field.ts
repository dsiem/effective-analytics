import { Input, type InputElement } from "effect/ui/kit";
import type { Child, H } from "./view.js";

export function field<Message>(
  h: H<Message>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly error?: string | undefined;
    readonly value: string;
    readonly onInput: (value: string) => Message;
    readonly type?: string;
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly control?: (input: InputElement<Message>) => Child<Message>;
  },
) {
  const input = Input(h, {
    props: { value: options.value, disabled: options.disabled },
    onUpdate: ({ value }) => options.onInput(value),
  })
    .id(options.id)
    .attrs({
      "aria-invalid": options.error ? "true" : undefined,
      "aria-describedby": options.error ? options.id + "-error" : undefined,
    })
    .class("wb-input")
    .attr("type", options.type ?? "text")
    .attr("placeholder", options.placeholder);
  return h.div.class("wb-field", options.className).children(
    h.label
      .attr("for", options.id)
      .class("wb-field-label")
      .children(options.label),
    options.control ? options.control(input) : input,
    options.error &&
      h.p
        .id(options.id + "-error")
        .class("text-sm wb-error-text")
        .attr("role", "alert")
        .children(options.error),
  );
}
