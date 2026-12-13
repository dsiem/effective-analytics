import { Effect, Layer, Redacted } from "effect";
import { workspace } from "@effective-analytics/lakehouse";
import { Settings } from "./settings.js";

export { Workspace } from "@effective-analytics/lakehouse";

// Taxi's snapshot, cached reports and shared annotations use app permissions.
export const workspaceLayer = Layer.unwrap(
  Effect.map(Settings, ({ host, token, clientId, clientSecret, profile }) =>
    workspace(host).asApp(
      Redacted.value(token)
        ? { token }
        : clientId && Redacted.value(clientSecret)
          ? { clientId, clientSecret, scope: "all-apis" }
          : { profile },
    ),
  ),
);
