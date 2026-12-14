# Viewer-scoped writebacks

For shared comments and private or shared saved filters, use the
[Lakebase capabilities](../packages/lakehouse/README.md#add-comments-and-saved-filters).
[Taxi](../apps/taxi-workbench/server/src/collaboration.ts) supplies its trip
and filter schemas. Its [database policies](../apps/taxi-workbench/scripts/collaboration-policy.ts)
validate those shapes. PostgreSQL determines the author from the viewer role.

For a custom workflow, declare your own function. The review starter limits
visibility to the requester and assigned reviewer and allows only the active
reviewer to decide.

## Declare a write once

Configure [Databricks Apps user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
with the `postgres` scope and [provision viewer roles](../apps/starter/README.md#host-reviews-in-lakebase).
In an Effect HTTP handler, call an operation with ordinary application values.

```ts
const saved =
  yield * addComment({ id, recordId: "trip-123", body: "Check fare" });
```

For example, suppose your database exposes
`public.add_comment(comment_id uuid, target text, message text)` and returns a
JSON object with `id` and `author`. Declare the operation on the server when
building the handlers. Use an Effect schema to translate field names once.

```ts
import { Effect, Schema } from "effect";
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";

const NewComment = Schema.Struct({
  id: Schema.String.check(Schema.isUUID(4)),
  recordId: Schema.NonEmptyString,
  body: Schema.NonEmptyString,
});

const comments = Effect.fn(function* (url: string) {
  const db = yield* DataApi.connect(url);
  return db.rpc("add_comment", {
    input: NewComment.pipe(
      Schema.encodeKeys({
        id: "comment_id",
        recordId: "target",
        body: "message",
      }),
    ),
    output: Schema.Struct({ id: Schema.String, author: Schema.String }),
  });
});
```

At startup, bind `const addComment = yield* comments(url)`. If the SQL argument
names already match, pass `input: NewComment` directly. For a function without
arguments, omit `input` and call it with `()`.

The operator supplies the URL. Keep schema and function names in server code.
Each call reads the current Effect HTTP request behind the trusted Apps proxy.
The operation encodes its input and decodes the response. A missing token or
denied role fails with `PermissionDenied`. Invalid arguments fail with
`InvalidRequest`, and an unexpected result shape fails with `UpstreamError`.

Each invocation runs in its own database transaction. To make appends safe
to retry, generate the ID once per intent and reuse it on retry. Enforce
uniqueness in PostgreSQL and verify that the stored author and content match
before acknowledging a replay. The client never retries a write automatically.
The comments example illustrates an application-defined function. The
starter ships the complete [review functions](../apps/starter/src/workflow/setup.sql).

## How reviews work

- [The client](../packages/lakehouse/src/data-api.ts) authenticates with the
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
state, use the [direct PostgreSQL pool](../packages/lakehouse/src/lakebase.ts). For workflows with repeated edits, add a version
predicate and a unique operation ID per edit. The two-step review stores
only its submission and terminal decision.
