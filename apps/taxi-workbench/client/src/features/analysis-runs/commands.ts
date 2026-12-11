import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { RouteReliabilityInput } from "@effective-analytics/taxi-contracts/route-reliability";
import {
  ApiError,
  apiErrorCodes,
} from "@effective-analytics/taxi-contracts/api";
import * as RunSubmission from "@effective-analytics/workbench-ui/run-submission";
import { clientRequests } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { RunHistory } from "./queries";
import { Message as M } from "./messages";

const encodeRouteReliabilityInput = Schema.encodeSync(RouteReliabilityInput);
const isApiError = Schema.is(ApiError);
const mayHaveStarted = (error: unknown) => {
  if (!isApiError(error)) return true;
  switch (error.error.code) {
    case apiErrorCodes.InvalidRequest:
    case apiErrorCodes.PermissionDenied:
    case "analysis_unavailable":
    case "auth_unavailable":
      return false;
    default:
      return true;
  }
};

export class SubmitAnalysisRun extends Command.Service<SubmitAnalysisRun>()(
  "SubmitAnalysisRun",
  {
    args: {
      input: RouteReliabilityInput,
    },
    success: Schema.Union([
      M.cases.AnalysisSubmitted,
      M.cases.SubmissionFailed,
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const request = yield* clientRequests;
      const submit = yield* RunSubmission.make({
        submit: (input: typeof RouteReliabilityInput.Type, requestId) =>
          request((client) =>
            client.analysisRuns.submit({ payload: { input, requestId } }),
          ),
        idempotency: {
          key: (input) => JSON.stringify(encodeRouteReliabilityInput(input)),
          retainIdOnFailure: mayHaveStarted,
        },
        onSettled: RunHistory.invalidate({}),
      });
      return ({ input }) =>
        submit(input).pipe(
          Effect.match({
            onSuccess: ({ id }) => M.AnalysisSubmitted({ id }),
            onFailure: (error) => M.SubmissionFailed({ error: failure(error) }),
          }),
        );
    }),
  );
}
