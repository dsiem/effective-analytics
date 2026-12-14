import { Effect, Schema } from "effect";
import { Lakebase } from "../src/index.js";

// The arguments of each method survive grouping and binding.
export const contracts = Effect.gen(function* () {
  const { current, byId } = yield* Effect.all({
    current: Lakebase.method("current", { output: Schema.String }),
    byId: Lakebase.method("by_id", {
      parameter: "id",
      input: Schema.FiniteFromString,
      output: Schema.Struct({ title: Schema.String }),
    }),
  });
  const title: string = (yield* byId(7)).title;
  const name: string = yield* current();
  // @ts-expect-error The argument is a number in the app, even though it travels as a string.
  yield* byId("7");
  // @ts-expect-error Required arguments cannot be omitted.
  yield* byId();
  // @ts-expect-error A zero-argument method accepts no payload.
  yield* current({ id: 7 });
  // @ts-expect-error A scalar needs an SQL parameter name.
  yield* Lakebase.method("by_id", {
    input: Schema.Finite,
    output: Schema.String,
  });
  return { title, name };
});
