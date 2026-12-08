import { Effect, Stream } from "effect";
import { Subscription } from "effect/ui";
import { telemetry } from "./domain";
import { M, type Model, type Msg } from "./model";
import type { TelemetryRequest, TelemetryResponse } from "./telemetry-query";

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

let worker: Worker | undefined;
let serial = 0;
function close() {
  worker?.terminate();
  worker = undefined;
}
function run(request: TelemetryRequest, key: string) {
  return Effect.callback<Msg>((resume) => {
    const fail = (message: string) => {
      close();
      resume(
        Effect.succeed(M.Investigated({ answer: { key, outcome: message } })),
      );
    };
    try {
      const current = (worker ??= new Worker(
        new URL("./telemetry.worker.ts", import.meta.url),
        { type: "module" },
      ));
      current.onmessage = ({ data }: MessageEvent<TelemetryResponse>) => {
        if (data.id !== request.id) return;
        if ("error" in data) return fail(data.error);
        resume(
          Effect.succeed(
            M.Investigated({
              answer: {
                key,
                outcome: data.result,
              },
            }),
          ),
        );
      };
      current.onerror = (e) => {
        e.preventDefault();
        fail(e.message || "Could not load browser PostgreSQL.");
      };
      current.onmessageerror = () => fail("Could not read the query response.");
      current.postMessage(request);
      return Effect.sync(() => {
        current.onmessage = null;
        current.onerror = null;
        current.onmessageerror = null;
      });
    } catch (error) {
      fail(String(error));
    }
  });
}
export function investigationSubscriptions(m: Model) {
  if (m.path !== "observations") return [];
  const { events, scope, key } = context(m);
  return [
    Subscription.make(
      "telemetry-worker",
      Stream.never.pipe(Stream.ensuring(Effect.sync(close))),
    ),
    Subscription.make("telemetry-query", key, () =>
      Stream.fromEffect(
        Effect.suspend(() =>
          run(
            { id: ++serial, revision: m.snapshot.revision, events, scope },
            key,
          ),
        ).pipe(Effect.delay("160 millis")),
      ),
    ),
  ];
}
