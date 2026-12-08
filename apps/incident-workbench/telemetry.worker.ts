import { ManagedRuntime, Schema } from "effect";
import { prepareInvestigation, TelemetryLive } from "./telemetry-query";

import { TelemetryRequest, type TelemetryResponse } from "./worker-protocol";
const decode = Schema.decodeUnknownSync(TelemetryRequest);
const runtime = ManagedRuntime.make(TelemetryLive);
const prepare = runtime.runPromise(prepareInvestigation);

// PGlite can reject a WASM download before its initialization promise settles.
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  self.reportError(event.reason);
});
self.onmessage = (event: MessageEvent<unknown>) => {
  const data = decode(event.data);
  void investigate(data);
};
async function investigate(data: TelemetryRequest) {
  const { id } = data;
  try {
    const run = await prepare;
    const result = await runtime.runPromise(run(data));
    self.postMessage({ id, result } satisfies typeof TelemetryResponse.Type);
  } catch (error) {
    self.postMessage({
      id,
      error: String(error),
    } satisfies typeof TelemetryResponse.Type);
  }
}
