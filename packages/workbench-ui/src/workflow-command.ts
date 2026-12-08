import { Command } from "effect/ui";
import { Effect, Schema, type Scope } from "effect";

/** Identifies the implementation supplied by a workflow's layer. */
export type WorkflowCommand<Name extends string> = Name extends string
  ? {
      readonly workflowCommand: Name;
    }
  : never;

/** Bind a reusable workflow's parameterized I/O to its native command service. */
export function workflowCommand<
  const Name extends string,
  const Fields extends Command.ArgsInput,
  Msg,
  R,
>(
  name: Name,
  args: Fields,
  success: Schema.Codec<Msg>,
  execute: (args: Command.ArgsOf<Fields>) => Effect.Effect<Msg, never, R>,
) {
  const definition = Command.Service<WorkflowCommand<Name>>()(name, {
    args,
    success,
  });
  const layer = definition.toLayer(
    Effect.map(
      Effect.context<Exclude<R, Scope.Scope>>(),
      (context) => (input) =>
        Effect.provideContext(Effect.scoped(execute(input)), context),
    ),
  );
  return {
    make: (...args: Command.MakeArgs<Command.ArgsOf<Fields>>) =>
      definition.make(...args),
    layer,
  };
}
