import { Effect, Schema } from "effect";
import type { AccessTokenError } from "@effective-analytics/databricks-workspace";
import { endpoint } from "@effective-analytics/databricks-workspace/http";
import * as Statement from "effect/sql/Statement";
import {
  AuthenticationError,
  AuthorizationError,
  ConnectionError,
  isSqlError,
  SqlError,
  SqlErrorReason,
  SqlSyntaxError,
  StatementTimeoutError,
  UnknownError,
} from "effect/sql/SqlError";

// Projection of the documented Statement Execution API response. Unknown fields
// are intentionally ignored so additive server changes do not break the driver.
// https://docs.databricks.com/api/statement-execution/v1/statement-execution
const StatementId = Schema.NonEmptyString.pipe(
  Schema.brand("DatabricksStatementId"),
);
const ExternalLink = Schema.Struct({
  chunk_index: Schema.Natural,
  row_count: Schema.optional(Schema.Natural),
  external_link: Schema.NonEmptyString,
  http_headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
export type ExternalLink = typeof ExternalLink.Type;
export const ResultChunk = Schema.Struct({
  chunk_index: Schema.optional(Schema.Natural),
  row_count: Schema.optional(Schema.Natural),
  external_links: Schema.optional(Schema.Array(ExternalLink)),
});
export const StatementHandle = Schema.Struct({
  statement_id: StatementId,
  status: Schema.Struct({
    state: Schema.Literals([
      "PENDING",
      "RUNNING",
      "SUCCEEDED",
      "FAILED",
      "CANCELED",
      "CLOSED",
    ]),
  }),
});
export type StatementHandle = typeof StatementHandle.Type;

export const StatementResponse = Schema.Struct({
  ...StatementHandle.fields,
  status: Schema.Struct({
    ...StatementHandle.fields.status.fields,
    error: Schema.optional(
      Schema.Struct({
        error_code: Schema.optional(Schema.String),
        message: Schema.optional(Schema.String),
      }),
    ),
    sql_state: Schema.optional(Schema.String),
  }),
  manifest: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
});
export type StatementResponse = typeof StatementResponse.Type;

export const Manifest = Schema.Struct({
  format: Schema.String,
  total_chunk_count: Schema.Natural,
  total_row_count: Schema.optional(Schema.Natural),
  truncated: Schema.optional(Schema.Boolean),
  chunks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        chunk_index: Schema.Natural,
        row_count: Schema.optional(Schema.Natural),
        row_offset: Schema.optional(Schema.Natural),
      }),
    ),
  ),
});

export const ArrowStatementResponse = Schema.Struct({
  ...StatementResponse.fields,
  manifest: Schema.optional(Manifest),
  result: Schema.optional(ResultChunk),
});

export type ResultChunk = typeof ResultChunk.Type;

export const failure = (message: string, operation: string) =>
  new SqlError({
    reason: new UnknownError({ cause: undefined, message, operation }),
  });

const hasOriginalReason = Schema.is(
  Schema.Struct({
    reason: Schema.Literals(
      SqlErrorReason.members.map((member) => member.fields._tag.schema.literal),
    ),
  }),
);
const decodeSqlErrorReason = Schema.decodeUnknownSync(SqlErrorReason);

/** An authorization failure on the warehouse statement itself. */
export const isStatementDenied = (error: unknown): boolean =>
  isSqlError(error) &&
  error.reason._tag === "AuthorizationError" &&
  error.reason.operation !== "authenticate" &&
  error.reason.operation !== "download";

/** Includes timeouts marked nonretryable because a statement may have run. */
export const isStatementTimeout = ({ reason }: SqlError): boolean =>
  reason._tag === "StatementTimeoutError" ||
  (reason._tag === "UnknownError" &&
    hasOriginalReason(reason.cause) &&
    reason.cause.reason === "StatementTimeoutError");

export const afterSubmission = (
  error: SqlError,
  statementId?: typeof StatementId.Type,
): SqlError => {
  // A write may have committed. Use a nonretryable tag that survives serialization.
  if (error.isRetryable) {
    return new SqlError({
      reason: new UnknownError({
        cause: {
          reason: error.reason._tag,
          ...(statementId === undefined ? {} : { statementId }),
        },
        operation: error.reason.operation,
        message: `${error.message}. Check the statement outcome before resubmitting.`,
      }),
    });
  }
  if (statementId === undefined) return error;
  const previous = error.reason.cause;
  return new SqlError({
    reason: decodeSqlErrorReason({
      _tag: error.reason._tag,
      message: error.reason.message,
      operation: error.reason.operation,
      ...(error.reason._tag === "UniqueViolation"
        ? { constraint: error.reason.constraint }
        : {}),
      cause: {
        statementId,
        ...(hasOriginalReason(previous) ? { reason: previous.reason } : {}),
      },
    }),
  });
};

export const timeout = (operation: string) =>
  new SqlError({
    reason: new StatementTimeoutError({
      cause: undefined,
      message: `Databricks ${operation} timed out`,
      operation,
    }),
  });

export const httpFailure = (status: number, operation: string) => {
  const props = {
    cause: undefined,
    message: `Databricks ${operation} returned HTTP ${status}`,
    operation,
  };
  return new SqlError({
    reason:
      status === 401
        ? new AuthenticationError(props)
        : status === 403
          ? new AuthorizationError(props)
          : status === 408 || status === 504
            ? new StatementTimeoutError(props)
            : status === 429 || status >= 500
              ? new ConnectionError(props)
              : new UnknownError(props),
  });
};

export const authenticationFailure = (error: AccessTokenError) => {
  const operation = "authenticate";
  if (error._tag === "OAuthError") {
    const { reason } = error;
    switch (reason.kind) {
      case "http":
        return httpFailure(reason.status, operation);
      case "timeout":
        return timeout(operation);
      case "invalid":
        return failure(error.message, operation);
      case "connection":
        return new SqlError({
          reason: new ConnectionError({
            cause: undefined,
            message: error.message,
            operation,
          }),
        });
    }
  }
  return new SqlError({
    reason: new AuthenticationError({
      cause: error,
      message: "Authentication unavailable",
      operation,
    }),
  });
};

export const statementFailure = (status: StatementResponse["status"]) => {
  const props = {
    cause: undefined,
    message: status.error?.message ?? `Databricks statement ${status.state}`,
    operation: "execute",
  };
  const code = status.error?.error_code;
  return new SqlError({
    reason:
      code === "UNAUTHENTICATED"
        ? new AuthenticationError(props)
        : code === "PERMISSION_DENIED" || status.sql_state?.startsWith("425")
          ? new AuthorizationError(props)
          : status.sql_state?.startsWith("42")
            ? new SqlSyntaxError(props)
            : code === "DEADLINE_EXCEEDED"
              ? new StatementTimeoutError(props)
              : new UnknownError(props),
  });
};

const secureEndpoint = endpoint();
const proxyEndpoint = endpoint(
  (url) => url.hostname === "storage-proxy.databricks.com" && !url.port,
);

export const decodeStorageUrl = (value: string, allowStorageProxy = false) =>
  Schema.decodeEffect(allowStorageProxy ? proxyEndpoint : secureEndpoint)(
    value,
  );

export class UnsupportedSqlFragment {
  constructor(readonly message: string) {}
}

export class TypedParameter {
  constructor(
    readonly type: string,
    readonly value: string | null,
  ) {}
}

const unsupportedParameter = () =>
  failure(
    "Unsupported SQL parameter; use sql.param for an explicit type",
    "bind",
  );

export const parameter = (input: unknown, index: number) => {
  // IN lists retain the fragment, while templates and record helpers pass its value.
  const segment =
    Statement.isFragment(input) && input.segments.length === 1
      ? input.segments[0]
      : undefined;
  const value = segment?._tag === "Parameter" ? segment.value : input;
  if (value instanceof UnsupportedSqlFragment)
    return Effect.fail(failure(value.message, "compile"));
  const bind = (type: string, value: string | null) =>
    Effect.succeed({ name: `p${index + 1}`, type, value });
  if (value instanceof TypedParameter) return bind(value.type, value.value);
  if (value === null || value === undefined) return bind("STRING", null);
  switch (typeof value) {
    case "string":
      return bind("STRING", value);
    case "boolean":
      return bind("BOOLEAN", String(value));
    case "bigint":
      return bind("BIGINT", String(value));
    case "number":
      if (
        !Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value))
      )
        return Effect.fail(unsupportedParameter());
      return bind(Number.isInteger(value) ? "BIGINT" : "DOUBLE", String(value));
    default:
      if (value instanceof Date)
        return Effect.try({
          try: () => value.toISOString(),
          catch: unsupportedParameter,
        }).pipe(Effect.flatMap((timestamp) => bind("TIMESTAMP", timestamp)));
      return Effect.fail(unsupportedParameter());
  }
};
