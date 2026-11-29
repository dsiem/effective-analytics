import type { Command } from "@effect/ui";

export interface Transition<Model, Message, R = never, Out = never> {
  readonly model: Model;
  readonly commands?: readonly Command.Command<Message, R>[];
  readonly outMessage?: Out;
}
