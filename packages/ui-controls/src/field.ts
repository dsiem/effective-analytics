import { Input, type InputElement } from "effect/ui/kit";
import type { Child, H } from "./view.js";

export function fieldError<Message>(h: H<Message>, id: string, error?: string) {
  const errorId = id + "-error";
  return {
    attributes: {
      "aria-invalid": error ? "true" : undefined,
      "aria-describedby": error ? errorId : undefined,
    } as const,
    message:
      error &&
      h.p
        .id(errorId)
        .class("wb-field-error")
        .attr("role", "alert")
        .children(error),
  };
}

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
  const error = fieldError(h, options.id, options.error);
  const input = Input(h, {
    props: { value: options.value, disabled: options.disabled },
    onUpdate: ({ value }) => options.onInput(value),
  })
    .id(options.id)
    .attrs(error.attributes)
    .class("wb-input")
    .attr("type", options.type ?? "text")
    .attr("placeholder", options.placeholder);
  return h.div
    .class("wb-field", options.className)
    .children(
      h.label
        .attr("for", options.id)
        .class("wb-field-label")
        .children(options.label),
      options.control ? options.control(input) : input,
      error.message,
    );
}
