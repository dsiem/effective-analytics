import { Query } from "effect/ui";
import { UserIdentity } from "@effective-analytics/workbench-core/contracts";
import { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import { Duration, Effect, Schema } from "effect";
import { clientRequests } from "../lib/api-client";
import { failure } from "../lib/command-result";
import { Notice } from "../lib/request-state";

export class Metadata extends Query.Service<Metadata>()("DatasetMetadata", {
  args: {},
  staleTime: Duration.infinity,
  success: DatasetMetadata,
  error: Notice,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) => () =>
        request((api) => api.analytics.metadata()).pipe(
          Effect.scoped,
          Effect.mapError(failure),
        ),
    ),
  );
}
export class Viewer extends Query.Service<Viewer>()("Viewer", {
  args: {},
  staleTime: Duration.infinity,
  success: Schema.NullOr(UserIdentity),
  error: Notice,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) => () =>
        request((api) => api.viewer.current()).pipe(
          Effect.scoped,
          Effect.mapError(failure),
        ),
    ),
  );
}
