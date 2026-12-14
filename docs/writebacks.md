# Viewer-scoped writebacks

For shared comments and private or shared saved filters, use the
[Lakebase capabilities](../packages/databricks-lakebase/README.md#add-comments-and-saved-filters).
[Taxi](../apps/taxi-workbench/server/src/collaboration.ts) supplies its trip
and filter schemas. Its [database policies](../apps/taxi-workbench/scripts/collaboration-policy.ts)
validate those shapes. PostgreSQL determines the author from the viewer role.

For a custom workflow, declare your own function. The review starter limits
visibility to the requester and assigned reviewer and allows only the active
reviewer to decide.

## Declare a write once

Configure [Databricks Apps user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
with the `postgres` scope and [provision viewer roles](../apps/starter/README.md#host-reviews-in-lakebase).
For a custom workflow, start with the argument your dashboard needs to pass.
Suppose `public.add_comment(draft jsonb)` accepts a draft and returns the
stored ID and author.

```ts
import { Effect, Schema } from "effect";
import * as DataApi from "@effective-analytics/databricks-lakebase/data-api";

const addComment = DataApi.rpc("add_comment", {
  parameter: "draft",
  input: Schema.Struct({
    id: Schema.String.check(Schema.isUUID(4)),
    recordId: Schema.NonEmptyString,
    body: Schema.NonEmptyString,
  }),
  output: Schema.Struct({ id: Schema.String, author: Schema.String }),
});

const comments = Effect.all({ add: addComment }).pipe(
  Effect.provide(DataApi.layer(url)),
);
```

At startup, `const { add } = yield* comments` binds the method. Inside the
handler, call `yield* add({ id, recordId: "trip-123", body: "Check fare" })`.
The method wraps the value in the SQL argument named `draft`. For several
named SQL arguments, omit `parameter` and provide an object codec. Use
`Schema.encodeKeys` when the argument names differ. For a function without
arguments, declare just its output and call the method with `()`.

The layer validates the configured Lakebase URL. Binding validates names.
Each method call encodes the input, resolves the current request's viewer
and decodes the result. A missing token or denied role fails with
`PermissionDenied`, invalid arguments fail with `InvalidRequest`, and an
unexpected result shape fails with `UpstreamError`.

Each invocation runs in its own database transaction. To make appends safe
to retry, generate the ID once per intent and reuse it on retry. Enforce
uniqueness in PostgreSQL and verify that the stored author and content match
before acknowledging a replay. The client never retries a write automatically.
The comments example illustrates an application-defined function. The
starter ships the complete [review functions](../apps/starter/src/workflow/setup.sql).

## From a method to the dashboard

The generated review workflow has two methods. Follow the same names
through the [HTTP contract](../apps/starter/src/workflow/api.ts),
[handlers](../apps/starter/src/workflow/store.ts) and
[dashboard](../apps/starter/src/workflow/page.ts).

| Action           | Dashboard                                       | HTTP                | Lakebase                 |
| ---------------- | ----------------------------------------------- | ------------------- | ------------------------ |
| Load the queue   | `reviews.list()`                                | `GET /api/reviews`  | `ea_review_queue()`      |
| Submit or decide | `Save.make({ payload })` targets `reviews.save` | `POST /api/reviews` | `ea_review_save(change)` |

Use the same `Change` schema for the HTTP payload and the RPC input.
When adding an action, specify the allowed transition in SQL first.
Add the intent to `Change`, teach `matches` how to recognize its committed
result and bind the control to that intent. Keep the operation ID stable
until the [model](../apps/starter/src/workflow/model.ts) confirms the result.
The [view](../apps/starter/src/workflow/views.ts) can then change independently.

- [The client](../packages/databricks-lakebase/src/data-api.ts) authenticates with the
  forwarded OAuth token. The [Data API](https://docs.databricks.com/aws/en/oltp/projects/data-api/)
  assumes the viewer's PostgreSQL role. No identity field travels in the payload.
- [The database](../apps/starter/src/workflow/setup.sql) enforces participant
  visibility and the single transition from Open to Approved or Returned.
  Immutable requester and reviewer roles and database timestamps record both
  actions. Removing a reviewer from the directory revokes assignment access.
- [The server](../apps/starter/src/workflow/hosted.ts) submits one intent per
  transaction and checks the committed result. Matching retries succeed,
  competing changes return 409 and denied changes return 403.
- [The form](../apps/starter/src/workflow/page.ts) keeps an unconfirmed intent
  so a lost response can be reconciled against the queue or retried with the
  same ID. Local development uses the same HTTP contract with loopback SQLite.

## Why this design

A deployed Databricks App with the `postgres` scope successfully used its
forwarded OAuth token to write through the Data API. PostgreSQL saw the
viewer role, enforced RLS and hid a row inserted by the project owner. An
unauthenticated call returned 401. This removes the need to assert viewer
identity through a session setting on a shared connection.

Each viewer needs a role that the Data API can assume. Keep the project
owner separate and review role names when accounts change. For app-owned
state, use the [direct PostgreSQL pool](../packages/databricks-lakebase/src/postgres.ts). For workflows with repeated edits, add a version
predicate and a unique operation ID per edit. The two-step review stores
only its submission and terminal decision.
