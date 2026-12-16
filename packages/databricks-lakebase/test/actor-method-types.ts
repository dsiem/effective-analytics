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

const account = Schema.String.pipe(Schema.brand("Account"));
const record = Schema.String.pipe(Schema.brand("Record"));
const payload = Schema.Struct({ title: Schema.String });
const save = actorMethod("app", "save", {
  input: Schema.Tuple([
    account,
    record,
    Schema.fromJsonString(payload),
    Schema.NullOr(Schema.FiniteFromString),
  ]),
  output,
  cardinality: "optional",
});

export const typed = Effect.gen(function* () {
  const who = account.make("alice");
  const what = record.make("abc");
  const data = { title: "title" };
  const saved: Option.Option<{ readonly id: number }> = yield* save(
    who,
    what,
    data,
    42,
  );
  yield* save(who, what, data, null);
  // @ts-expect-error Both identifiers encode as text but have distinct brands.
  yield* save(what, who, data, null);
  // @ts-expect-error The argument must be a typed object before encoding.
  yield* save(who, what, "{}", null);
  // @ts-expect-error A nullable argument is still required.
  yield* save(who, what, data);
  // @ts-expect-error Extra arguments are rejected.
  yield* save(who, what, data, null, false);
  // @ts-expect-error Only the fourth argument admits null.
  yield* save(null, what, data, null);
  const invalid = {
    input: Schema.Tuple([payload]),
    output,
    cardinality: "one",
  } as const;
  // @ts-expect-error The object needs a scalar encoder even when options are stored separately.
  actorMethod("app", "save", invalid);
  return saved;
});

export const inputScoped: Types.Equals<
  Effect.Services<ReturnType<typeof save>>,
  ActorTransaction
> = true;
export const inputErrors: Types.Equals<
  Effect.Error<ReturnType<typeof save>>,
  | Effect.Error<ReturnType<typeof one>>
  | import("../src/postgres.js").ActorMethodInputError
> = true;
