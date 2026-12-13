import { Effect } from "effect";
import {
  bindJob,
  type JobDefinition,
} from "@effective-analytics/workbench-core/jobs";
import { Workspace } from "./workspace.js";

export const job = <Input, Report, E, R>(
  definition: JobDefinition<Input, Report, E, R>,
) =>
  Effect.map(Workspace, ({ request }) =>
    bindJob(
      {
        request,
        statusOf: (error) =>
          error._tag === "UpstreamError" ? error.upstreamStatus : undefined,
      },
      definition,
    ),
  );
