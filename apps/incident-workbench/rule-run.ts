import { Effect, Schema, Stream } from "effect";
import { Subscription } from "effect/ui";
import { checkRevision } from "./changes";
import { M, type Model } from "./model";
import { Outcome } from "./rule-results";
import { withCandidate } from "./rule-workspace";
import type { ReferenceRequest } from "./worker-protocol";
import { requestWorker } from "./worker-request";

const decode = Schema.decodeUnknownSync(Outcome);

function check(request: typeof ReferenceRequest.Type) {
  return Effect.acquireUseRelease(
    Effect.try({
      try: () =>
        new Worker(new URL("./rule.worker.ts", import.meta.url), {
          type: "module",
        }),
      catch: String,
    }),
    (worker) => requestWorker(worker, request, decode),
    (worker) => Effect.sync(() => worker.terminate()),
  ).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () =>
        Effect.fail(
          "The check exceeded 30 seconds. Try one rule or narrow its query.",
        ),
    }),
    Effect.catch(Effect.succeed),
  );
}

export function referenceSubscriptions(model: Model) {
  const run = model.referenceRun;
  if (
    !run ||
    run.outcome !== null ||
    run.revision !== checkRevision(model.snapshot)
  )
    return [];
  const { revision, id, baseline, exampleId } = run;
  const source = exampleId === undefined ? {} : { exampleId };
  return [
    Subscription.make(
      "rule-references",
      [revision, id, baseline, exampleId ?? null],
      () =>
        Stream.fromEffect(
          check({
            ...source,
            workspace: withCandidate(model.snapshot.workspace, run.candidate),
            id,
            baseline,
          }).pipe(
            Effect.map((outcome) =>
              M.ReferencesDone({ revision, id, baseline, outcome, ...source }),
            ),
          ),
        ),
    ),
  ];
}
