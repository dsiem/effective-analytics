import { Context, Effect, Layer, Schema, Stream } from "effect";
import { Subscription } from "effect/ui";
import { telemetry } from "./domain";
import { M, type Model } from "./model";
import { type TelemetryRequest, TelemetryResponse } from "./worker-protocol";
import { requestWorker } from "./worker-request";

export function context(m: Model) {
  const { workspace, revision } = m.snapshot;
  const events = telemetry(workspace);
  const f = m.filters;
  const ticket = workspace.incidents.find((i) => i.id === f.incident);
  const latest = events.at(-1)?.at ?? ticket?.created ?? 0;
  const periods = ticket
    ? ([
        ["10", "±10 minutes"],
        ["30", "±30 minutes"],
        ["60", "±1 hour"],
        ["360", "±6 hours"],
        ["1440", "±1 day"],
      ] as const)
    : ([
        ["60", "Latest hour"],
        ["360", "Latest 6 hours"],
        ["1440", "Latest day"],
        ["10080", "Latest week"],
      ] as const);
  const period =
    f.period === "all"
      ? "all"
      : (periods.find(([id]) => id === f.period)?.[0] ?? periods[0][0]);
  const all = period === "all";
  const radius = Number(period) * 60_000;
  const from = Number(f.from),
    to = Number(f.to);
  const zoomed =
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(to) &&
    from < to &&
    from >= 0 &&
    to < 8.64e15;
  const start = zoomed
    ? from
    : all
      ? (events[0]?.at ?? latest)
      : (ticket?.created ?? latest) - radius;
  const end = zoomed
    ? to
    : all
      ? latest
      : ticket
        ? ticket.created + radius
        : latest;
  const scope = {
    start,
    end,
    device: f.device ?? "",
    version: f.version ?? "",
    signal: f.signal ?? "",
    search: f.search ?? "",
  };
  return {
    events,
    ticket,
    period,
    periods,
    zoomed,
    scope,
    key: JSON.stringify([revision, scope, m.attempt]),
  };
}

const decode = Schema.decodeUnknownSync(TelemetryResponse);

function makeWorker() {
  let worker: Worker | undefined;
  let serial = 0;
  const close = Effect.sync(() => {
    worker?.terminate();
    worker = undefined;
  });
  const query = (input: Omit<TelemetryRequest, "id">) =>
    Effect.gen(function* () {
      const current = yield* Effect.try({
        try: () =>
          (worker ??= new Worker(
            new URL("./telemetry.worker.ts", import.meta.url),
            { type: "module" },
          )),
        catch: String,
      });
      const id = ++serial;
      const reply = yield* requestWorker(current, { ...input, id }, (data) => {
        const response = decode(data);
        return response.id === id ? response : undefined;
      });
      if ("error" in reply) return yield* Effect.fail(reply.error);
      return reply.result;
    }).pipe(
      Effect.tapError(() => close),
      Effect.catch(Effect.succeed),
    );
  return { close, query };
}

export class TelemetryWorker extends Context.Service<
  TelemetryWorker,
  ReturnType<typeof makeWorker>
>()("incidents/TelemetryWorker") {
  static readonly layer = Layer.sync(TelemetryWorker, makeWorker);
}

export function investigationSubscriptions(m: Model) {
  if (m.path !== "observations") return [];
  const { events, scope, key } = context(m);
  return [
    Subscription.make(
      "telemetry-worker",
      Stream.never.pipe(
        Stream.ensuring(TelemetryWorker.use(({ close }) => close)),
      ),
    ),
    Subscription.make("telemetry-query", key, () =>
      Stream.fromEffect(
        TelemetryWorker.use(({ query }) =>
          query({ revision: m.snapshot.revision, events, scope }),
        ).pipe(
          Effect.delay("160 millis"),
          Effect.map((outcome) => M.Investigated({ answer: { key, outcome } })),
        ),
      ),
    ),
  ];
}
