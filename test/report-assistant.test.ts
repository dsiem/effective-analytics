import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AcceptedReportTurn,
  makeReportAssistant,
} from "@dsiem/genie-client/report-assistant";
import { createAssistant } from "@dsiem/workbench-ui/assistant";
import { Effect, Schema } from "effect";
import type { HtmlBuilder } from "foldkit/html";
import { expect, given, role, scene } from "foldkit/scene";

test("a failed Genie answer read retries the accepted turn without submitting again", async () => {
  const requests: string[] = [];
  let canRead = false;
  const assistant = makeReportAssistant(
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
  const report = createAssistant({
    scope: Schema.Struct({ station: Schema.String }),
    connect: () => Effect.succeed({ configured: true }),
    suggestion: ({ station }) => `What changed at ${station}?`,
    setup: "",
    turn: {
      receipt: AcceptedReportTurn,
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
  const { Message } = report;
  const finish = async (step: ReturnType<typeof report.init>) => {
    const [command, ...rest] = step.commands ?? [];
    assert.ok(command);
    assert.deepEqual(rest, []);
    return report.update(step.model, await Effect.runPromise(command.effect));
  };
  const connected = await finish(report.init({ station: "North" }));
  const accepted = await finish(
    report.update(connected.model, Message.Submit()),
  );
  assert.equal(requests.length, 1);
  const firstRead = await finish(accepted);

  const feature = {
    ...report,
    view: (
      model: typeof report.Model.Type,
      h: HtmlBuilder<typeof Message.Type>,
    ) =>
      h.section([], report.view(model, h, { onMessage: (message) => message })),
  };
  scene(
    feature,
    given(firstRead.model),
    expect(role("button", { name: "Retry answer" })).toExist(),
  );

  assert.equal(
    (report.update(firstRead.model, Message.Submit()).commands ?? []).length,
    0,
  );
  canRead = true;
  const retry = report.update(firstRead.model, Message.RetryAnswer());
  assert.equal(
    (report.update(retry.model, Message.RetryAnswer()).commands ?? []).length,
    0,
  );
  const completed = await finish(retry);
  assert.deepEqual(requests, [
    "POST /api/2.0/genie/spaces/space/start-conversation",
    "GET /api/2.0/genie/spaces/space/conversations/accepted-conversation/messages/accepted-message",
    "GET /api/2.0/genie/spaces/space/conversations/accepted-conversation/messages/accepted-message",
  ]);
  assert.equal(completed.model._tag, "Ready");
  assert.deepEqual(completed.model.turns[0]?.answer.text, [
    "More rain last week.",
  ]);
});
