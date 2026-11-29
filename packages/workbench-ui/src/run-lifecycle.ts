import { Command, Component, Query } from "@effect/ui";
import {
  type Duration,
  Effect,
  Layer,
  Option,
  Schema,
  type Scope,
} from "effect";
import { AsyncResult } from "effect/reactivity";

export type Phase<Details = unknown> =
  | { readonly _tag: "Ready" }
  | ({ readonly _tag: "Pending"; readonly pollAfter: Duration.Input } & Details)
  | ({ readonly _tag: "Terminal" } & Details);

export interface Visit<Id> {
  readonly id: Id;
  readonly visit: number;
}

/** A fresh visit checks status before it can read a report. Pending runs keep polling. */
export function make<
  const Name extends string,
  Id,
  Status,
  StatusError,
  Report,
  ReportError,
  StatusR,
  ReportR,
>(options: {
  readonly name: Name;
  readonly id: Schema.Codec<Id, unknown>;
  readonly status: Schema.Codec<Status, unknown>;
  readonly statusError: Schema.Codec<StatusError, unknown>;
  readonly report: Schema.Codec<Report, unknown>;
  readonly reportError: Schema.Codec<ReportError, unknown>;
  readonly loadStatus: (id: Id) => Effect.Effect<Status, StatusError, StatusR>;
  readonly loadReport: (id: Id) => Effect.Effect<Report, ReportError, ReportR>;
  readonly phase: (status: Status) => Phase;
}) {
  const args = { id: options.id, visit: Schema.Int };
  const visitQuery = { args, staleTime: 0, idleTimeToLive: 0 };
  const prefix = `@dsiem/workbench-ui/RunLifecycle/${options.name}` as const;
  const statusName = `${prefix}/Status` as const;
  const reportName = `${prefix}/Report` as const;
  const StatusQuery = Query.Service<{ readonly runQuery: typeof statusName }>()(
    statusName,
    {
      ...visitQuery,
      success: options.status,
      error: options.statusError,
      refetchInterval: (result) => {
        const latest = AsyncResult.value(result);
        if (Option.isNone(latest)) return undefined;
        const phase = options.phase(latest.value);
        return phase._tag === "Pending" ? phase.pollAfter : undefined;
      },
    },
  );
  const ReportQuery = Query.Service<{ readonly runQuery: typeof reportName }>()(
    reportName,
    {
      ...visitQuery,
      success: options.report,
      error: options.reportError,
    },
  );
  const retryStatus = Command.make(`${prefix}/RetryStatus`, { args }, (visit) =>
    StatusQuery.invalidate(visit).pipe(Effect.as(Component.noop)),
  );
  const retryReport = Command.make(`${prefix}/RetryReport`, { args }, (visit) =>
    ReportQuery.invalidate(visit).pipe(Effect.as(Component.noop)),
  );
  const layer = Layer.merge(
    StatusQuery.toLayer(scopedRead(options.loadStatus)),
    ReportQuery.toLayer(scopedRead(options.loadReport)),
  );
  return {
    layer,
    retryStatus: (visit: Visit<Id>) => retryStatus.make(visit),
    retryReport: (visit: Visit<Id>) => retryReport.make(visit),
    queries: <Props>(selection: (props: Props) => Visit<Id> | undefined) =>
      ({
        status: {
          query: StatusQuery,
          restore: false,
          dropPrevious: true,
          args: ({ props }: { readonly props: Props }) => selection(props),
        },
        report: {
          query: ReportQuery,
          restore: false,
          dropPrevious: true,
          args: ({
            props,
            queries,
          }: {
            readonly props: Props;
            readonly queries: {
              readonly status: AsyncResult.AsyncResult<Status, StatusError>;
            };
          }) =>
            AsyncResult.isSuccess(queries.status) &&
            options.phase(queries.status.value)._tag === "Ready"
              ? selection(props)
              : undefined,
        },
      }) as const,
  };
}

function scopedRead<Id, A, E, R>(read: (id: Id) => Effect.Effect<A, E, R>) {
  return Effect.map(
    Effect.context<Exclude<R, Scope.Scope>>(),
    (context) =>
      ({ id }: Visit<Id>) =>
        read(id).pipe(Effect.scoped, Effect.provideContext(context)),
  );
}
