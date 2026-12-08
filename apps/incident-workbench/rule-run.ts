import { checkRevision } from "./changes";
import { Effect, Stream } from "effect";
import { withCandidate } from "./rule-workspace";
import { Subscription } from "effect/ui";
import { M, type Model, type Msg } from "./model";
import type { Outcome } from "./rule-results";

export function referenceSubscriptions(model: Model) {
  const run = model.referenceRun;
  if (
    !run ||
    run.outcome !== null ||
    run.revision !== checkRevision(model.snapshot)
  )
    return [];
  const { revision, id, baseline } = run;
  const source =
    run.exampleId === undefined ? {} : { exampleId: run.exampleId };
  return [
    Subscription.make(
      "rule-references",
      JSON.stringify([revision, id, baseline, run.exampleId]),
      () =>
        Stream.fromEffect(
          Effect.callback<Msg>((resume) => {
            let worker: Worker | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const close = () => {
              clearTimeout(timer);
              worker?.terminate();
            };
            const finish = (outcome: Outcome) => {
              close();
              resume(
                Effect.succeed(
                  M.ReferencesDone({
                    revision,
                    id,
                    baseline,
                    outcome,
                    ...source,
                  }),
                ),
              );
            };
            try {
              worker = new Worker(
                new URL("./rule.worker.ts", import.meta.url),
                { type: "module" },
              );
              timer = setTimeout(
                () =>
                  finish(
                    "The check exceeded 30 seconds. Try one rule or narrow its query.",
                  ),
                30_000,
              );
              worker.onmessage = ({ data }: MessageEvent<Outcome>) =>
                finish(data);
              worker.onerror = (e) =>
                finish(e.message || "Could not start the SQL worker.");
              worker.onmessageerror = () =>
                finish("Could not read the rule results.");
              worker.postMessage({
                ...source,
                workspace: withCandidate(
                  model.snapshot.workspace,
                  run.candidate,
                ),
                id,
                baseline,
              });
              return Effect.sync(close);
            } catch (error) {
              finish(String(error));
            }
          }),
        ),
    ),
  ];
}
