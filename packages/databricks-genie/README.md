# Ask Databricks Genie from Effect

Use `@effective-analytics/databricks-genie` on the server with Node.js 22.19+ and Effect
`~4.2.0`. The client supports Chat and Agent mode.
From the repository root, run `pnpm install --frozen-lockfile` and
`pnpm --filter @effective-analytics/databricks-genie... run build`.

For a single-user report, start with the helper below. If you already have
an authenticated HTTP client or need to manage conversations for several
viewers, go to [Chat](#chat-mode) or [Agent](#agent-mode).

## Use a workspace identity

Import `genie` from `@effective-analytics/databricks-genie/workspace`.
Inside an Effect, `const { chat, agent, downloads } = yield* genie(spaceId)`
binds all three clients to the [current workspace](../databricks-workspace/).
Provide a fresh viewer layer for each request or use the app identity for
shared data. See [Taxi](../../apps/taxi-workbench/server/src/genie/service.ts).

## Ask a question about a report

Create one assistant for the lifetime of your server. Supply your HTTPS
workspace origin, server-side token, and Genie space ID. Tell Genie how
the filters on your page correspond to columns in the table.

```ts
import { Effect } from "effect";
import * as ReportAssistant from "@effective-analytics/databricks-genie/report-assistant";

const assistant = ReportAssistant.make(
  { host, token, spaceId },
  {
    table: "weather.daily",
    filterInstructions: "Apply region to station_region.",
  },
);

const answer = await Effect.runPromise(
  assistant.ask({
    question: "Which stations recorded frost?",
    filters: { region: "North" },
    context: { title: "Daily temperatures" },
    continuation: null,
  }),
);
```

Display `answer.text` and `answer.tables`. Each inline table has up to 100
rows. Check `truncated` before presenting it as complete. Pass
`answer.continuation` with the next question. If you get
`ExpiredContinuation`, start a new conversation.

### Provide the assistant as an Effect service

Build `ReportAssistant.layer` once at server startup so requests share the
signing key. The layer accepts a redacted token and fails with
`InvalidWorkspaceOrigin` if the host is invalid. Supply an Effect HTTP client
that rejects redirects and does not retry submissions.

```ts
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import * as ReportAssistant from "@effective-analytics/databricks-genie/report-assistant";

const live = ReportAssistant.layer(
  { host, token: Redacted.make(token), spaceId },
  {
    table: "weather.daily",
    filterInstructions: "Apply region to station_region.",
  },
).pipe(Layer.provide(FetchHttpClient.layer));

const submit = Effect.gen(function* () {
  const assistant = yield* ReportAssistant.Assistant;
  return yield* assistant.submit({
    question: "Which stations recorded frost?",
    filters: { region: "North" },
    context: {},
    continuation: null,
  });
});
```

Provide `live` to the server program that runs `submit` and resumes receipts.
Rebuilding the layer for each request invalidates earlier receipts.

### Recover an answer without submitting twice

If readers might close the page, call `assistant.submit(input)` first. Save
its signed receipt, then call `assistant.resume(receipt)` to read the answer.
You can repeat that read after a reload. The one-call example above also
returns the receipt in `error.accepted` if it fails with `AnswerUnavailable`.
If submission itself is unconfirmed, check Genie before asking again.

Treat the receipt as a bearer credential. Anyone who holds it can resume
that turn on this assistant instance. Restarting the server invalidates the
receipt and continuation. For a shared app, see how the [taxi service](../../apps/taxi-workbench/server/src/genie/access.ts)
checks the viewer on each request.

## Chat mode

Pass `GenieChat.make` a space ID and a function that sends authenticated
requests and returns parsed JSON in an Effect. See the [app transport](../../apps/taxi-workbench/server/src/genie/service.ts)
and the [Genie API](https://docs.databricks.com/api/genie/v1/conversation).

```ts
import { Effect } from "effect";
import { GenieChat } from "@effective-analytics/databricks-genie";

const client = GenieChat.make({ spaceId, request });
const operation = await Effect.runPromise(
  client.submit({ content: "What data is available?" }),
);
const answer = await Effect.runPromise(client.complete(operation));
```

Save the operation before waiting. Use its `conversationId` for follow-ups.
`complete` waits up to two minutes, including time for query attachments.
To control the deadline yourself, call `poll(operation)` for one status
check at a time, then `result(operation)` when complete. A pending or
unavailable query result can fail with `GenieChat.QueryUnavailable`.

Both modes return `GenieAnswer`, with attachments in response order and
an optional count of unsupported attachments in `warning`. Inline Chat
results can be partial. For CSV, create `GenieDownload.make({ spaceId, request })`,
call `download({ conversationId, messageId, attachmentId })`, and consume
the byte stream in the same Effect scope.

## Agent mode

Agent mode requires workspace access to the Databricks Agent mode API. Pass the
Genie space ID as `agentId` to
`GenieAgent.make({ agentId, requestJson, requestEvents })`.
`requestJson` returns the parsed body for item and cancel requests.
`requestEvents` sends the submission body with `Accept: text/event-stream`
and runs the supplied reader on the response byte stream within the HTTP
response scope. The reader returns the operation IDs from `response.created`.
[App transport](../../apps/taxi-workbench/server/src/genie/service.ts)

Use `submit`, `poll`, and `result` as in Chat mode. Agent operations carry a
response ID, and `result` returns the final report. Use each conversation ID
with the mode that created it. Call `cancel(operation)` to stop an Agent
response in Databricks.

If `poll` returns `unresolved`, Genie has yet to show that response in its
conversation history. Retry within your polling deadline using the same IDs.

## Include the visible rows in either mode

When using the lower-level clients, pass the table and filter rules to `analysisQuestion`. Each
question carries its own filter values and can include a snapshot of the
visible report. Both modes accept the resulting string as `content`.

```ts
import {
  analysisQuestion,
  recentRowsSnapshot,
} from "@effective-analytics/databricks-genie";

const data = recentRowsSnapshot({
  fields: { stationCount: 2, unit: "°C" },
  rowsKey: "readings",
  rows: [
    { station: "Ridge", temperature: -2.5 },
    { station: "Valley", temperature: 3.1 },
  ],
  maxLength: 2000,
});

const content = analysisQuestion(
  {
    table: "weather.daily",
    filterInstructions: "Apply region to station_region.",
  },
  {
    content: "Which stations recorded frost?",
    filters: { region: "North" },
    context: { title: "Daily temperatures", ...(data ? { data } : {}) },
  },
);
```

Supply rows in chronological order to retain the newest rows within the
JSON character limit. When the fixed fields alone exceed the limit,
`recentRowsSnapshot` returns `undefined` so the caller can supply a smaller
summary. The table and filter instructions come from server configuration.
Filter values and snapshots come from the current view.

Effective Analytics is independently maintained and is not affiliated with or endorsed by Databricks, Inc.
