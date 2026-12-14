import type { bindJob } from "@effective-analytics/databricks-jobs";
import type { JobRunId } from "@effective-analytics/databricks-jobs/contracts";
import type {
  LocalRunId,
  make,
} from "@effective-analytics/workbench-core/local-runs";

export function checkRunIds(
  jobs: ReturnType<typeof bindJob>,
  local: ReturnType<typeof make>,
  remoteId: JobRunId,
  localId: LocalRunId,
) {
  jobs.get(remoteId);
  local.result(localId);
  // @ts-expect-error A PostgreSQL identity cannot address a Databricks run.
  jobs.get(localId);
  // @ts-expect-error A Databricks run ID cannot select a local report.
  local.result(remoteId);
}
