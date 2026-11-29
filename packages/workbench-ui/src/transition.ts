import type { Command } from "@effect/ui";

export interface Transition<Model, Message, R = never, Out = never> {
  readonly model: Model;
  readonly commands?: readonly Command.Command<Message, R>[];
  readonly outMessage?: Out;
}

export type TransitionServices<T> =
  T extends Transition<unknown, unknown, infer R, unknown> ? R : never;
