import assert from "node:assert/strict";
import { test } from "node:test";
import * as ReportAssistant from "@effective-analytics/databricks-genie/report-assistant";
import * as Assistant from "@effective-analytics/workbench-ui/assistant";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

test("a failed Genie answer read retries the accepted turn without submitting again", async () => {
  const requests: string[] = [];
  let canRead = false;
  const assistant = ReportAssistant.make(
    { host: "https://workspace.example", token: "fixture", spaceId: "space" },
    { table: "readings", filterInstructions: "" },
    async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(`${init?.method} ${url.pathname}`);
      if (init?.method === "POST")
        return Response.json({
          conversation_id: "accepted-conversation",
          message: { message_id: "accepted-message" },
        });
      if (!canRead) return new Response(null, { status: 503 });
      return Response.json({
        conversation_id: "accepted-conversation",
        message_id: "accepted-message",
        status: "COMPLETED",
        attachments: [{ text: { content: "More rain last week." } }],
      });
    },
  );
  const report = Assistant.make({
    scope: Schema.Struct({ station: Schema.String }),
    connect: () => Effect.succeed({ configured: true }),
    suggestion: ({ station }) => `What changed at ${station}?`,
    setup: "",
    turn: {
      receipt: ReportAssistant.Receipt,
      submit: ({ scope, question, continuation }) =>
        assistant
          .submit({ question, continuation, filters: scope, context: {} })
          .pipe(Effect.mapError((error) => error.message)),
      resume: (receipt) =>
        assistant
          .resume(receipt)
          .pipe(Effect.mapError((error) => error.message)),
    },
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(report, {
        scope: { station: "North" },
      });
      const submit = HtmlLocator.role("button", { name: "Send to Genie" });
      yield* play.click(submit);
      yield* play.expect(submit).toBeDisabled();
      const retry = HtmlLocator.role("button", { name: "Retry answer" });
      yield* play.expect(retry).toExist();
      canRead = true;
      yield* play.click(retry);
      yield* play.expect(retry).toBeAbsent();
      yield* play.expect(Locator.text("More rain last week.")).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
  assert.deepEqual(requests, [
    "POST /api/2.0/genie/spaces/space/start-conversation",
    "GET /api/2.0/genie/spaces/space/conversations/accepted-conversation/messages/accepted-message",
    "GET /api/2.0/genie/spaces/space/conversations/accepted-conversation/messages/accepted-message",
  ]);
});
