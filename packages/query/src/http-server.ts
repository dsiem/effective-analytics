import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { isSqlError } from "effect/sql/SqlError";
import { ExecutionError } from "./compute-plans.js";
import type { Read } from "./read.js";
import { QueryFailed } from "./http.js";

function failure(error: unknown, payload: unknown) {
  if (
    error instanceof ExecutionError &&
    error.reason === "Input" &&
    error.parameter !== undefined &&
    typeof payload === "object" &&
    payload !== null &&
    Object.hasOwn(payload, error.parameter)
  )
    return HttpApiError.BadRequest.singleton;
  if (
    isSqlError(error) &&
    error.reason._tag === "AuthorizationError" &&
    error.reason.operation !== "authenticate" &&
    error.reason.operation !== "download"
  )
    return new HttpApiError.Forbidden({});
  return QueryFailed.make({});
}

type Contract = { readonly payload: Schema.Top; readonly row: Schema.Top };
type Execute<C extends Contract, Services> = Read<
  C["payload"]["Type"],
  C["row"]["Type"],
  unknown,
  Services
>["all"];

// A parameterless function can normally stand in for one with required inputs.
// A report must not silently lose a required filter when bound to a read.
type ReadInput<Args extends readonly unknown[]> = Args extends readonly []
  ? Record<never, never>
  : Exclude<Args[0], undefined>;

export function handler<
  C extends Contract,
  Services,
  All extends Execute<C, Services>,
>(
  contract: C,
  read: { readonly all: All & Execute<NoInfer<C>, Services> } & (ReadInput<
    Parameters<All>
  > extends C["payload"]["Type"]
    ? unknown
    : never),
) {
  // Prepared reads and SQL adapters already decoded storage values. Only check
  // the public domain here, including refinements TypeScript cannot express.
  const validate = Schema.decodeUnknownEffect(
    Schema.Array(Schema.toType<C["row"]>(contract.row)),
  );
  return ({ payload }: { readonly payload: C["payload"]["Type"] }) =>
    read.all(payload).pipe(
      Effect.flatMap(validate),
      Effect.mapError((error) => failure(error, payload)),
    );
}
