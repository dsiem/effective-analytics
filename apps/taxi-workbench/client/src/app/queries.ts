import { Duration, Layer } from "effect";
import { UiHttpApi } from "effect/ui";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { ApiClient, withUiRequestDeadline } from "../lib/api-client";

export class Metadata extends UiHttpApi.QueryService<Metadata>()(
  "DatasetMetadata",
  {
    api: AppApi,
    client: ApiClient,
    group: "analytics",
    endpoint: "metadata",
    staleTime: Duration.infinity,
  },
) {
  static override readonly layer = this.toLayer(
    withUiRequestDeadline(this),
  ).pipe(Layer.provide(super.layer));
}

export class Viewer extends UiHttpApi.QueryService<Viewer>()("Viewer", {
  api: AppApi,
  client: ApiClient,
  group: "viewer",
  endpoint: "current",
  staleTime: Duration.infinity,
}) {
  static override readonly layer = this.toLayer(
    withUiRequestDeadline(this),
  ).pipe(Layer.provide(super.layer));
}
