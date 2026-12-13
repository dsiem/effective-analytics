import { Effect, type Types } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { ExecutionError } from "./compute-plans.js";
import { type Binding, checkBinding } from "./read-binding.js";
import type { Read } from "./read.js";
import { QueryFailed, type Report } from "./http.js";

type Execute<C extends Report, E, R> = Read<
  C["payload"]["Type"],
  C["row"]["Type"],
  E,
  R
>["all"];

type Policy<E> = {
  readonly classifyError: (error: NoInfer<E>) => 400 | 403 | 502 | undefined;
};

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

// TypeScript's structural assignability permits dropping nested optional filters.
type SameInput<Args extends readonly unknown[], Payload> =
  Payload extends Readonly<Record<string, never>>
    ? unknown
    : Types.EqualsWith<Exclude<Args[0], undefined>, Payload, unknown, never>;

/** Direct binding preserves the public parameters of the declared or prepared read. */
export function handler<C extends Report, E, R, All extends Execute<C, E, R>>(
  report: C,
  read: Binding & { readonly all: All & Execute<NoInfer<C>, E, R> } & SameInput<
      Parameters<All>,
      C["payload"]["Type"]
    >,
  options?: Policy<E>,
) {
  checkBinding(report, read);
  return serve<C, E, R>(
    report,
    (input) => read.all(input),
    (error) => {
      const status = options?.classifyError(error);
      if (status !== undefined) return status;
      if (
        error instanceof ExecutionError &&
        error.reason === "Input" &&
        error.parameter !== undefined
      )
        return 400;
      return 502;
    },
  );
}

/** An adapter owns its input mapping. Server-supplied values are private by default. */
export function customHandler<
  C extends Report,
  E,
  R,
  All extends Execute<C, E, R>,
>(
  report: C,
  all: All &
    Execute<NoInfer<C>, E, R> &
    SameInput<Parameters<All>, C["payload"]["Type"]>,
  options?: Policy<E>,
) {
  return serve<C, E, R>(
    report,
    all,
    (error) => options?.classifyError(error) ?? 502,
  );
}

function serve<C extends Report, E, R>(
  report: C,
  execute: Execute<C, E, R>,
  classify: (error: E) => 400 | 403 | 502,
) {
  const respond = HttpServerResponse.schemaJson<
    readonly unknown[],
    C["success"]["EncodingServices"]
  >(report.success);
  return ({ payload }: { readonly payload: C["payload"]["Type"] }) =>
    execute(payload).pipe(
      Effect.mapError((error) => failure(classify(error))),
      Effect.flatMap((rows) =>
        respond(rows).pipe(Effect.mapError(() => QueryFailed.make({}))),
      ),
    );
}
