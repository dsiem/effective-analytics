import { Effect } from "effect";

// A warm worker can still reply to a cancelled query. Ignore those replies.
export function requestWorker<A>(
  worker: Worker,
  request: unknown,
  decode: (data: unknown) => A | undefined,
) {
  return Effect.acquireUseRelease(
    Effect.sync(() => new AbortController()),
    ({ signal }) =>
      Effect.callback<A, string>((resume) => {
        worker.addEventListener(
          "message",
          (event: MessageEvent<unknown>) => {
            try {
              const answer = decode(event.data);
              if (answer !== undefined) resume(Effect.succeed(answer));
            } catch {
              resume(Effect.fail("Could not read the worker response."));
            }
          },
          { signal },
        );
        worker.addEventListener(
          "error",
          (event) => {
            event.preventDefault();
            resume(
              Effect.fail(event.message || "Could not start the SQL worker."),
            );
          },
          { signal },
        );
        worker.addEventListener(
          "messageerror",
          () => resume(Effect.fail("Could not read the worker response.")),
          { signal },
        );
        try {
          worker.postMessage(request);
        } catch (error) {
          resume(Effect.fail(String(error)));
        }
      }),
    (controller) => Effect.sync(() => controller.abort()),
  );
}
