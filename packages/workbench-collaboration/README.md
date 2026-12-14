# Workbench collaboration

Install `@effective-analytics/workbench-collaboration` and
`@effective-analytics/databricks-lakebase` alongside `effect`.
`Collaboration` provides comments and saved filters. `Lakebase` binds them
and any custom methods to one viewer layer. The
[Lakebase Data API](../databricks-lakebase/#call-lakebase-as-the-viewer)
authenticates each request as the current viewer.

## Add comments and saved filters

Use these server-side capabilities when a viewer should be able to comment on a
record or save a private or shared query. Configure them once when building
your HTTP handlers.

```ts
import { Effect, Schema } from "effect";
import { Lakebase } from "@effective-analytics/databricks-lakebase";
import { Collaboration } from "@effective-analytics/workbench-collaboration";

const Order = Schema.Struct({
  reference: Schema.String,
  remaining: Schema.Int,
});
const orders = Effect.all({
  find: Lakebase.method("find_order", {
    input: Schema.Struct({ reference: Schema.String }),
    output: Schema.NullOr(Order),
  }),
  comments: Collaboration.comments(Order, (order) => order.reference),
  filters: Collaboration.savedFilters(Schema.Struct({ region: Schema.String })),
}).pipe(Effect.provide(Lakebase.layer(url)));
```

The example assumes your app provides `find_order(reference text)`.
At startup, bind `const { find, comments, filters } = yield* orders`.
Inside a request, call the operations with application values. The client
uses the configured credential source when the Effect runs. Generate a UUID once
per new comment or filter and keep it through retries.

```ts
const followUp = Effect.fn(function* (commentId: string, filterId: string) {
  const note = yield* comments.add({
    id: commentId,
    record: { reference: "A-17", remaining: 6 },
    body: "Expedite",
  });
  const saved = yield* filters.save({
    id: filterId,
    title: "Follow up",
    body: "",
    filters: { region: "EMEA" },
    visibility: "private",
    version: null,
  });
  return { note, saved };
});
```

- `comments.counts(ids)` and `comments.list({ recordId, cursor })` read shared
  threads. Retrying the same author, ID, record key and body returns the
  original snapshot even if the record has changed.
- `filters.list({ q, ids, cursor })` accepts any subset of the search fields.
  Both lists return `{ rows, nextCursor }`. Omit the cursor for the first page.
- Edit with `filters.save` using the current version. Pin with
  `filters.pin({ id, version, pinned: true })`. Delete with
  `filters.remove({ id, version })`. Only the creator can change a shared filter.
  Replaying the latest identical write succeeds. A stale edit returns
  `SavedFilterConflict`. Deletion erases the content and retains an owner,
  ID and version for retries.

### Install the database functions

Use **one collaboration store per dedicated database**. The public functions,
viewer directory and application policies belong to that store. Pick a stable
application key and keep it across deployments. Run setup as the table owner
with an Effect PostgreSQL client. Expose only `public` through the Data API.

```ts
import { installCollaboration } from "@effective-analytics/workbench-collaboration/setup";

const setup = installCollaboration(sql, {
  application: "orders",
  policies: installOrderPolicies,
});
```

Setup creates `record_comments`, `saved_filters` and the viewer directory in
the private `ea_collaboration` schema, plus five invoker functions in `public`.
The optional `policies` function receives the same SQL client and runs inside
the setup transaction. A failure rolls back the entire installation. Repeating
setup with the same key is safe. A different key fails with
`CollaborationDatabaseConflict` before the policies run. The key guards against
accidental provisioning. PostgreSQL roles control access at runtime.
See [Taxi's installer](../../apps/taxi-workbench/scripts/lakebase-schema.ts).
Configure the
`postgres` user scope and
[provision each viewer](../../apps/taxi-workbench/DEPLOYMENT.md#provision-viewers)
before accepting requests.

PostgreSQL enforces attribution, shared reads, private ownership and allowed
changes. The application defines the JSON shapes. Direct Data API callers
can skip TypeScript validation, so add database constraints or restrictive
policies for your record and filter shapes before granting access. See
[Taxi's policies](../../apps/taxi-workbench/scripts/collaboration-policy.ts)
and [HTTP handlers](../../apps/taxi-workbench/server/src/collaboration.ts).
Comments are shared across provisioned viewers. For records with narrower
visibility, add matching read and insert policies on the comment table.
