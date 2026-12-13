import type { RelNode } from "./ir.js";
import type { SqlArgument } from "./planner-contracts.js";
import { logicalParameters } from "./input-schema.js";

declare const bound: unique symbol;
export interface Bound {
  readonly [bound]: true;
}

type Origin =
  | { readonly source: object }
  | { readonly source: RelNode; readonly args: readonly SqlArgument[] };

// Copying a read and replacing its execution function must not transfer its
// authority to classify input errors. Keep the proof on the original instance.
const origins = new WeakMap<object, Origin>();

function register<T extends object>(
  read: T,
  origin: Origin,
): Readonly<T> & Bound {
  origins.set(read, origin);
  return Object.freeze(read) as Readonly<T> & Bound;
}

export function bindRead<T extends object>(source: object, read: T) {
  return register(read, { source });
}

export function bindPrepared<T extends object>(
  source: RelNode,
  args: readonly SqlArgument[],
  read: T,
) {
  while (source._tag === "Provide") source = source.input;
  return register(read, { source, args });
}

export function checkBinding(source: object, read: Bound) {
  const origin = origins.get(read);
  if (!origin || origin.source !== source)
    throw new TypeError(
      "Bind the same declaration or pass an explicit input function",
    );
  if (!("args" in origin)) return;

  const pending = logicalParameters(origin.source);
  for (const arg of origin.args) {
    if (arg._tag !== "Param") continue;
    if (pending.get(arg.name)?.id !== arg.id)
      throw new TypeError(
        "Supply private parameters through an explicit input function",
      );
    pending.delete(arg.name);
  }
  if (pending.size)
    throw new TypeError(
      `Prepared read ignores inputs: ${Array.from(pending.keys()).join(", ")}`,
    );
}
