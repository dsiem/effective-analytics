import assert from "node:assert/strict";
import { test } from "node:test";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Deferred, Effect, Schema } from "effect";
import { createAssistant } from "../src/assistant.js";
import type { AssistantAnswer } from "../src/assistant-answer.js";

const Survey = Schema.Struct({ station: Schema.String, days: Schema.Natural });
const north = { station: "North", days: 7 },
  south = { station: "South", days: 30 };
const answer = (value: string): typeof AssistantAnswer.Type => ({
  continuation: value,
  text: [value],
  tables: [],
});
const send = HtmlLocator.role("button", { name: "Send to Genie" });
const field = (label: string) => HtmlLocator.role("textbox", { name: label });

test("a keyed scope keeps a draft on equal props and interrupts the abandoned conversation", async () => {
  const gate = Deferred.makeUnsafe<typeof AssistantAnswer.Type, string>();
  const calls: Array<{
    question: string;
    continuation: string | null;
    scope: typeof Survey.Type;
  }> = [];
  let interrupted = false;
  const Chat = createAssistant({
    scope: Survey,
    connect: () => Effect.succeed({ configured: true }),
    suggestion: (scope) => "Compare " + scope.station,
    setup: "",
    ask: (input) => {
      calls.push(input);
      return input.question === "Old question"
        ? Deferred.await(gate).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted = true;
              }),
            ),
          )
        : Effect.succeed(answer("current-token"));
    },
  });
  const Page = Html.component({
    name: "SurveyPage",
    props: Schema.Struct({ survey: Schema.NullOr(Survey) }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      h.main.children(
        h.props.survey &&
          Chat(h, {
            key: JSON.stringify(h.props.survey),
            props: { scope: h.props.survey },
          }),
      ),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, { survey: north });
      yield* play.type(field("Question"), "Old question");
      play.root.setProps({ survey: { ...north } });
      yield* play.expect(field("Question")).toHaveValue("Old question");
      yield* play.click(send);
      yield* play.expect(send).toBeDisabled();
      play.root.setProps({ survey: null });
      yield* play.expect(send).toBeAbsent();
      assert.equal(interrupted, true);
      play.root.setProps({ survey: south });
      yield* play.expect(field("Question")).toHaveValue("Compare South");
      play.root.setProps({ survey: north });
      yield* play.expect(field("Question")).toHaveValue("Compare North");
      yield* play.click(send);
      yield* play.type(field("Follow-up question"), "Show daily readings");
      yield* play.click(send);
      yield* play.click("New conversation");
      yield* play.click(send);
      assert.deepEqual(
        calls.map(({ continuation }) => continuation),
        [null, null, "current-token", null],
      );
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("a failed connection retries the current scope and an answer failure preserves its draft", async () => {
  let connects = 0,
    answers = 0;
  const Chat = createAssistant({
    scope: Survey,
    setup: "",
    suggestion: (scope) => scope.station,
    connect: (scope) => {
      assert.deepEqual(scope, south);
      return ++connects === 1
        ? Effect.fail("Offline")
        : Effect.succeed({ configured: true });
    },
    ask: () =>
      ++answers === 1
        ? Effect.fail("Warehouse offline")
        : Effect.succeed(answer("Recovered")),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Chat, { scope: south });
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Offline");
      yield* play.click("Retry connection");
      yield* play.click(send);
      yield* play.expect(field("Question")).toHaveValue("South");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Warehouse offline");
      yield* play.click(send);
      yield* play
        .expect(HtmlLocator.role("heading", { name: "South" }))
        .toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
