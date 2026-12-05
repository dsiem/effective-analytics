import { Button } from "effect/ui/kit";
import type { Child, H } from "../primitives.js";

export interface ButtonOptions<Message> {
  readonly label: Child<Message>;
  readonly onClick?: Message;
  readonly type?: "button" | "submit";
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly variant?: "outline" | "primary" | "ghost" | "destructive";
  readonly size?: "default" | "small" | "icon";
  readonly className?: string;
}

export const button = <Message>(
  h: H<Message>,
  options: ButtonOptions<Message>,
) =>
  Button(h, {
    props: {
      type: options.type,
      disabled: options.disabled || options.busy,
      focusableWhenDisabled: options.busy && !options.disabled,
    },
    onPress: options.onClick,
  })
    .attr("aria-busy", options.busy ? "true" : undefined)
    .class(
      "wb-btn",
      `wb-btn-${options.variant ?? "outline"}`,
      `wb-btn-${options.size ?? "default"}`,
      options.className,
    )
    .children(options.label);
