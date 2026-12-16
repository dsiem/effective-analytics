import { Effect, Option, Schema, type Types } from "effect";
import { actorMethod, type ActorTransaction } from "../src/postgres.js";

const output = Schema.Struct({ id: Schema.FiniteFromString });
const one = actorMethod("app", "get", { output, cardinality: "one" });
const optional = actorMethod("app", "find", {
  output,
  cardinality: "optional",
});
const many = actorMethod("app", "list", { output, cardinality: "many" });

export const contracts = Effect.gen(function* () {
  const id: number = (yield* one("a")).id;
  const found: Option.Option<{ readonly id: number }> = yield* optional(
    1,
    null,
  );
  const rows: readonly { readonly id: number }[] = yield* many(true);
  // @ts-expect-error The decoded column is a number.
  const text: string = (yield* one()).id;
  // @ts-expect-error Optional results must be unwrapped.
  const missing = (yield* optional()).id;
  // @ts-expect-error The result schema does not relax the scalar argument contract.
  yield* one({ id: 1 });
  // @ts-expect-error Validated methods must declare their cardinality.
  actorMethod("app", "list", { output });
  return { id, found, rows, text, missing };
});

type Required = Effect.Services<ReturnType<typeof one>>;
export const scoped: Types.Equals<Required, ActorTransaction> = true;

// Wrappers using TypeScript utility types must keep the original raw signature.
export const rawArgs: Parameters<typeof actorMethod> = ["app", "get"];
const raw = actorMethod("app", "get");
export const rawReturn: Types.Equals<
  ReturnType<typeof actorMethod>,
  typeof raw
> = true;
