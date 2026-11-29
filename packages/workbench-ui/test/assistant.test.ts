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

test("a scope change interrupts the pending question and starts a new conversation", async () => {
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
      play.root.setProps({ survey: { ...north } });
      yield* play.expect(send).toBeDisabled();
      assert.equal(interrupted, false);
      play.root.setProps({ survey: south });
      yield* play.expect(field("Question")).toHaveValue("Compare South");
      assert.equal(interrupted, true);
      play.root.setProps({ survey: null });
      yield* play.expect(send).toBeAbsent();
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

test("changing a root assistant's scope checks the connection and clears its continuation", async () => {
  const connections: Array<typeof Survey.Type> = [];
  const questions: Array<{
    scope: typeof Survey.Type;
    continuation: string | null;
  }> = [];
  const Chat = createAssistant({
    scope: Survey,
    setup: "",
    suggestion: ({ station, days }) => `Compare ${station} over ${days} days`,
    connect: (scope) => {
      connections.push(scope);
      return Effect.succeed({ configured: true });
    },
    turn: {
      receipt: Schema.String,
      submit: ({ scope, continuation, question }) => {
        questions.push({ scope, continuation });
        return Effect.succeed(question);
      },
      resume: (question) =>
        question === "Same survey"
          ? Effect.fail("Read interrupted")
          : Effect.succeed(answer("first-token")),
    },
  });
  const longer = { ...north, days: 30 };
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Chat, { scope: north });
      yield* play.click(send);
      yield* play.type(field("Follow-up question"), "Same survey");
      play.root.setProps({ scope: { days: 7, station: "North" } });
      yield* play.click(send);
      const retry = HtmlLocator.role("button", { name: "Retry answer" });
      yield* play.expect(retry).toExist();
      play.root.setProps({ scope: longer });
      yield* play.expect(retry).toBeAbsent();
      yield* play
        .expect(field("Question"))
        .toHaveValue("Compare North over 30 days");
      yield* play.click(send);
      assert.deepEqual(connections, [north, longer]);
      assert.deepEqual(questions, [
        { scope: north, continuation: null },
        { scope: north, continuation: "first-token" },
        { scope: longer, continuation: null },
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
