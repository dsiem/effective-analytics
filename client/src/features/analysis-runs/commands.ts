import { Effect, Option, Schema } from "effect";
import { Command } from "@effect/ui";
import { AnalysisInput } from "@dsiem/taxi-contracts/analysis-runs";
import { Id } from "@dsiem/taxi-contracts/schema";
import { clientRequests } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { RunHistory } from "./queries";
import { Message as M } from "./messages";

export class SubmitAnalysisRun extends Command.Service<SubmitAnalysisRun>()(
  "SubmitAnalysisRun",
  {
    args: {
      input: AnalysisInput,
      retryId: Schema.Option(Id),
    },
    success: Schema.Union([
      M.cases.AnalysisSubmitted,
      M.cases.SubmissionFailed,
    ]),
    invalidates: () => [RunHistory.entry({})],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ input, retryId }) =>
          Effect.suspend(() => {
            const requestId = Option.getOrElse(retryId, () =>
              crypto.randomUUID(),
            );
            return request((client) =>
              client.analysisRuns.submit({ payload: { input, requestId } }),
            ).pipe(
              Effect.scoped,
              Effect.match({
                onSuccess: ({ id }) => M.AnalysisSubmitted({ id }),
                onFailure: (cause) =>
                  M.SubmissionFailed({ requestId, error: failure(cause) }),
              }),
            );
          }),
    ),
  );
}
