import { ManagedRuntime } from "effect";
import {
  prepareInvestigation,
  TelemetryLive,
  type TelemetryRequest,
  type TelemetryResponse,
} from "./telemetry-query";

const runtime = ManagedRuntime.make(TelemetryLive);
const prepare = runtime.runPromise(prepareInvestigation);

// PGlite can reject a WASM download before its initialization promise settles.
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  self.reportError(event.reason);
});
self.onmessage = async ({ data }: MessageEvent<TelemetryRequest>) => {
  const { id } = data;
  try {
    const run = await prepare;
    const result = await runtime.runPromise(run(data));
    self.postMessage({ id, result } satisfies TelemetryResponse);
  } catch (error) {
    self.postMessage({ id, error: String(error) } satisfies TelemetryResponse);
  }
};
