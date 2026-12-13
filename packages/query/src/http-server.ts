import { Effect, Schema, SchemaAST } from "effect";
import { HttpApiError } from "effect/http-api";
import { isInputErrorFor, preparedParameters } from "./compute-plans.js";
import type { Read } from "./read.js";
import { QueryFailed } from "./http.js";

function failure(status: 400 | 403 | 502) {
  switch (status) {
    case 400:
      return HttpApiError.BadRequest.singleton;
    case 403:
      return new HttpApiError.Forbidden({});
    case 502:
      return QueryFailed.make({});
  }
}

type Contract = { readonly payload: Schema.Top; readonly row: Schema.Top };
type Execute<C extends Contract, Services, E> = Read<
  C["payload"]["Type"],
  C["row"]["Type"],
  E,
  Services
>["all"];

// Function assignability alone allows a read to drop optional filters or even
// the whole argument. Only a strictly empty payload can omit all input keys.
type ReadInput<Args extends readonly unknown[]> = Args extends readonly []
  ? Record<never, never>
  : Exclude<Args[0], undefined>;

type AcceptsPayload<Input, Payload> = [Input] extends [Payload]
  ? Payload extends Readonly<Record<string, never>>
    ? unknown
    : keyof Payload extends keyof Input
      ? unknown
      : never
  : never;

function checkPreparedInputs(all: object, payload: Schema.Top) {
  const parameters = preparedParameters(all);
  if (parameters) {
    const input = Schema.toType(payload).ast;
    if (
      !SchemaAST.isObjects(input) ||
      input.indexSignatures.some((index) => !SchemaAST.isNever(index.type))
    )
      throw new TypeError(
        "Use a read adapter for a payload without fixed parameter names",
      );
    const keys = input.propertySignatures.map((p) => String(p.name));
    const names = new Set(parameters.map((p) => p.name));
    const ignored = keys.filter((key) => !names.has(key));
    if (ignored.length)
      throw new TypeError(
        `Prepared read ignores report inputs: ${ignored.join(", ")}`,
      );
    if (keys.length !== names.size)
      throw new TypeError(
        "Supply private parameters through an explicit read adapter",
      );
  }
}

export function handler<
  C extends Contract,
  Services,
  E,
  All extends Execute<C, Services, E>,
>(
  contract: C,
  read: {
    readonly all: All & Execute<NoInfer<C>, Services, E>;
  } & AcceptsPayload<ReadInput<Parameters<All>>, C["payload"]["Type"]>,
  options?: {
    /** Return undefined to keep the default classification for this failure. */
    readonly classifyError: (error: NoInfer<E>) => 400 | 403 | 502 | undefined;
  },
) {
  checkPreparedInputs(read.all, contract.payload);
  // Prepared reads and SQL adapters already decoded storage values. Only check
  // the public domain here, including refinements TypeScript cannot express.
  const validate = Schema.decodeUnknownEffect(
    Schema.Array(Schema.toType<C["row"]>(contract.row)),
  );
  return ({ payload }: { readonly payload: C["payload"]["Type"] }) =>
    read.all(payload).pipe(
      Effect.mapError((error) =>
        failure(
          options?.classifyError(error) ??
            (isInputErrorFor(error, payload) ? 400 : 502),
        ),
      ),
      Effect.flatMap((rows) =>
        validate(rows).pipe(Effect.mapError(() => QueryFailed.make({}))),
      ),
    );
}
