# Service contracts

The Databricks clients and Workbench share a small set of Effect schemas
and tagged failures. This package has only an Effect peer dependency.

- `@effective-analytics/service-contracts/jobs` defines `JobRunId`,
  `JobRunState`, `JobRunSummary`, `JobRunNotFound` and `JobReportPending`.
  A run ID must be a positive safe integer. Local SQL reports and remote
  runs use the same validated ID.
- `@effective-analytics/service-contracts/errors` defines `InvalidRequest`,
  `PermissionDenied` and `ServiceUnavailable`, plus the `permissionDenied`
  and `unavailable` constructors.

```ts
import { Schema } from "effect";
import { JobRunId } from "@effective-analytics/service-contracts/jobs";

const decodeRunId = Schema.decodeUnknownSync(JobRunId);
const details = runs.get(decodeRunId(17));
```

[Workspace Jobs](../databricks-workspace/#bind-a-databricks-job) translates
Databricks responses into run summaries. Workspace owns upstream status codes
and permission mapping. [Workbench core](../workbench-core/) adds request,
report and collaboration contracts for applications.
