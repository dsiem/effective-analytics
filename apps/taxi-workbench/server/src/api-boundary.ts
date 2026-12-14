import { observeRead } from "@effective-analytics/lakehouse";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiMiddleware } from "effect/http-api";
import {
  apiErrorCodes,
  ApiNoStore,
  ApiWritePolicy,
  invalidRequestBody,
  RequestValidationErrors,
  serviceErrorSuffixes,
  UpstreamFailureStatus,
} from "@effective-analytics/taxi-contracts/api";
import type { ServiceError } from "./errors.js";

const isUpstreamFailureStatus = Schema.is(UpstreamFailureStatus);
const upstreamStatusFields = (error: ServiceError) =>
  error._tag === "UpstreamError" &&
  isUpstreamFailureStatus(error.upstreamStatus)
    ? { upstreamStatus: error.upstreamStatus }
    : {};

type ErrorBody<Code extends string> = {
  error: { code: Code; message: string; upstreamStatus?: number };
};

type ApiErrorResponse<E extends ServiceError> = E extends {
  readonly _tag: infer Tag extends keyof typeof serviceErrorSuffixes;
  readonly service: infer Service extends string;
}
  ? ErrorBody<`${Service extends "jobs" ? "analysis" : Service}${(typeof serviceErrorSuffixes)[Tag]}`>
  : E extends { readonly _tag: infer Tag extends keyof typeof apiErrorCodes }
    ? ErrorBody<(typeof apiErrorCodes)[Tag]>
    : never;

function encodeError<E extends ServiceError>(error: E): ApiErrorResponse<E>;
function encodeError(error: ServiceError) {
  return {
    error: {
      code:
        "service" in error
          ? `${error.service === "jobs" ? "analysis" : error.service}${serviceErrorSuffixes[error._tag]}`
          : apiErrorCodes[error._tag],
      message: error.message,
      ...upstreamStatusFields(error),
    },
  };
}

export const withApiErrors = <A, E extends ServiceError, R>(
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.tapError((error) => {
      switch (error._tag) {
        case "OperationTimeout":
          return Effect.logWarning("API dependency timed out", {
            service: error.service,
            errorTag: error._tag,
          });
        case "ServiceUnavailable":
        case "UpstreamError":
          return Effect.logError("API dependency failed", {
            service: error.service,
            errorTag: error._tag,
            ...upstreamStatusFields(error),
          });
        default:
          return Effect.void;
      }
    }),
    Effect.mapError(encodeError<E>),
  );

export const RequestValidationErrorsLive =
  HttpApiMiddleware.layerSchemaErrorTransform(
    RequestValidationErrors,
    (error) =>
      error.kind === "Body" || error.kind === "ResponseHeaders"
        ? Effect.fail(error)
        : Effect.fail(invalidRequestBody()),
  );

export const ApiNoStoreLive = Layer.succeed(
  ApiNoStore,
  (effect, { group, endpoint }) =>
    Effect.suspend(() => {
      const requestId =
        group.identifier === "analytics" ? crypto.randomUUID() : undefined;
      const read = requestId
        ? observeRead(effect, { report: endpoint.identifier, requestId })
        : effect;
      return HttpEffect.withPreResponseHandler(read, (_request, response) =>
        Effect.succeed(
          HttpServerResponse.setHeaders(response, {
            "Cache-Control": "no-store",
            ...(requestId ? { "x-report-id": requestId } : {}),
          }),
        ),
      );
    }),
);

function allowsWrite(request: HttpServerRequest.HttpServerRequest) {
  const { origin, referer, "sec-fetch-site": site } = request.headers;
  // Browsers compute this before a hosting proxy can rewrite the public URL.
  if (origin === "null") return false;
  if (site !== undefined) return site === "same-origin";
  if (origin === undefined && referer === undefined) return true;
  const target =
    URL.parse(request.originalUrl) ??
    Option.getOrUndefined(HttpServerRequest.toURL(request));
  const source = origin ?? URL.parse(referer ?? "")?.origin;
  return target !== undefined && source === target.origin;
}

export const ApiWritePolicyLive = Layer.succeed(
  ApiWritePolicy,
  (effect, { endpoint }) => {
    if (
      endpoint.method === "GET" ||
      endpoint.method === "HEAD" ||
      endpoint.method === "OPTIONS"
    )
      return effect;
    // Effect otherwise interprets a missing Content-Type as JSON.
    const reject = (message: string) =>
      HttpServerResponse.jsonUnsafe(invalidRequestBody(message), {
        status: 400,
      });
    return Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!allowsWrite(request))
        return reject("Send browser requests from the same origin as the app.");
      if (endpoint.payload.size > 0 && !request.headers["content-type"])
        return reject("Specify the request Content-Type.");
      return yield* effect;
    });
  },
);
