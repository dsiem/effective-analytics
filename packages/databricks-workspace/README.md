# Databricks workspace

Use `@effective-analytics/databricks-workspace` to choose an app or viewer
identity once per request. A workspace supplies authenticated JSON and event
stream requests without requiring a SQL warehouse, Genie space or database.

```ts
import { Effect } from "effect";
import {
  Workspace,
  workspace,
  type ProxyHeaders,
} from "@effective-analytics/databricks-workspace";

const identity = workspace(host);
const currentUser = Workspace.use((client) =>
  client.request("/api/2.0/preview/scim/v2/Me"),
);
const onRequest = (headers: ProxyHeaders) =>
  currentUser.pipe(Effect.provide(identity.asUser(headers)));
```

## Run on behalf of a viewer

Enable [user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
and request the scopes your app uses, including `sql` for warehouse queries.
Viewers need warehouse access and the relevant Unity Catalog grants.

- Only accept [headers set by the Databricks Apps proxy](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/http-headers).
  Block direct access to the server. The layer trusts the proxy to pair
  `x-forwarded-user` with `x-forwarded-access-token`. It checks their form but
  cannot authenticate arbitrary headers sent by a browser.
- Build a fresh `asUser` layer per request. Missing or malformed credentials
  fail with `PermissionDenied` before the report runs. There is no app fallback.
  Keep tokens and request headers out of logs.
- Keep catalog reads, queries, streams and downloads inside the same layer.
  A later authenticated SQL page needs the same factory and viewer, and uses
  the new request's token. Do not share layers, prepared reports, result bytes
  or download links across viewers. Check ownership and current permissions
  before returning stored results or accepting a conversation ID.

## Use the caller ID with or without delegation

For an identity-only operation, `forwardedUserId(headers)` reads a single
`x-forwarded-user` value from trusted Apps ingress. It does not read the token
or contact the workspace. A missing, empty or ambiguous ID fails with
`PermissionDenied`. The app still decides whether that user can access a record.

For delegated work, capture the ID and token together at ingress. Use the
callback's ID for application checks and the supplied `Workspace` for the
operation. Both come from the same snapshot, even if the proxy headers object
is reused before the effect runs.

```ts
import { Effect } from "effect";
import {
  forwardedUserId,
  workspace,
  Workspace,
  type ProxyHeaders,
} from "@effective-analytics/databricks-workspace";

const identity = workspace(host);
const identify = (headers: ProxyHeaders) => forwardedUserId(headers);
const profile = (headers: ProxyHeaders) => {
  const asViewer = identity.withViewer(headers);
  return asViewer((userId) =>
    Effect.gen(function* () {
      const client = yield* Workspace;
      const me = yield* client.request("/api/2.0/preview/scim/v2/Me");
      return { userId, me };
    }),
  );
};
```

Keep `asViewer` within one request. Missing or malformed delegation fails
before the callback runs, even with an app workspace in scope. Use the existing
`asUser(headers)` layer when the operation only needs a delegated workspace.

## Compose services

- `yield* Workspace` exposes the principal and authenticated JSON and event
  stream requests. Use fixed workspace API paths controlled by your server.
- `viewerRequest(origin)` binds a server-configured HTTPS origin and reads
  the viewer token for each JSON request. Only use a trusted origin, never
  a URL supplied by the viewer.
- [`warehouseSession`](../databricks-sql/#run-a-warehouse-query-as-the-viewer-or-app)
  combines workspace identity with a SQL warehouse.
- [`genie(spaceId)`](../databricks-genie/#use-a-workspace-identity) returns
  chat, agent and download clients for the current workspace.
- [Lakebase](../databricks-lakebase/) resolves the viewer per Data API call.
  Its optional PostgreSQL pool requires an app workspace.
- `yield* job(definition)` from [Databricks Jobs](../databricks-jobs/)
  submits and monitors runs as the chosen caller.
  The job's configured run-as identity determines who executes its tasks.
- `asApp` accepts a redacted token, OAuth client credentials (default scope
  `sql`), or a Databricks CLI profile for local development. Taxi explicitly
  uses `all-apis` for its shared workspace services.
- Import `clientCredentials` from `@effective-analytics/databricks-workspace/oauth`
  to create an expiry-aware token effect for a client with its own transport.
  The token effect reports `OAuthError`. Workspace HTTP requests wrap that
  failure in `ServiceUnavailable` for the `auth` service. The SQL client maps it
  to `SqlError` with `reason.operation === "authenticate"`.
