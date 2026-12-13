import { Effect, type Types } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { ExecutionError } from "./sql-codec.js";
import { type Bound, checkBinding } from "./read-binding.js";
import type { Read } from "./read.js";
import { QueryFailed, type Report } from "./http.js";

type Input<C extends Report> = C["contract"]["input"]["Type"];

type Execute<C extends Report, E, R> = Read<
  Input<C>,
  C["contract"]["row"]["Type"],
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

type Handler<C extends Report, R> = (request: {
  readonly payload: Input<C>;
}) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  ReturnType<typeof failure>,
  R | C["success"]["EncodingServices"]
>;

/** Bind the original read, preserving public argument errors. */
export function handler<C extends Report, E, R, All extends Execute<C, E, R>>(
  report: C,
  read: Bound & { readonly all: All & Execute<NoInfer<C>, E, R> } & SameInput<
      Parameters<All>,
      Input<C>
    >,
  options?: Policy<E>,
): Handler<C, R>;
/** A function owns the input mapping. Its failures are private by default. */
export function handler<C extends Report, E, R, All extends Execute<C, E, R>>(
  report: C,
  run: All & Execute<NoInfer<C>, E, R> & SameInput<Parameters<All>, Input<C>>,
  options?: Policy<E>,
): Handler<C, R>;
export function handler<C extends Report, E, R>(
  report: C,
  read: (Bound & { readonly all: Execute<C, E, R> }) | Execute<C, E, R>,
  options?: Policy<E>,
) {
  const direct = typeof read !== "function";
  if (direct) checkBinding(report.source, read);
  const execute: Execute<C, E, R> = direct ? read.all : read;
  const classify = (error: E): 400 | 403 | 502 => {
    const status = options?.classifyError(error);
    if (status !== undefined) return status;
    return direct &&
      error instanceof ExecutionError &&
      error.reason === "Input" &&
      error.parameter !== undefined
      ? 400
      : 502;
  };
  return ({ payload }: { readonly payload: Input<C> }) =>
    respond(report, execute(payload), { classifyError: classify });
}

/** Encode a request-scoped read after the caller has supplied its input and identity. */
export function respond<C extends Report, E, R>(
  report: C,
  read: Effect.Effect<readonly NoInfer<C>["contract"]["row"]["Type"][], E, R>,
  options?: Policy<E>,
) {
  const encode = HttpServerResponse.schemaJson<
    readonly unknown[],
    C["success"]["EncodingServices"]
  >(report.success);
  return read.pipe(
    Effect.mapError((error) => failure(options?.classifyError(error) ?? 502)),
    Effect.flatMap((rows) =>
      encode(rows).pipe(Effect.mapError(() => QueryFailed.make({}))),
    ),
  );
}
