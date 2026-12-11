import { Html } from "effect/ui/html";
import { Locator, TestHost } from "effect/ui/testing";
import {
  HtmlLocator,
  HtmlPlay,
  TestGlobalEvents,
  TestHtmlHost,
} from "effect/ui/html/testing";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Latch, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { Message as M } from "../src/features/genie/messages";
import {
  Conversation,
  ConversationSurface,
} from "../src/features/genie/conversation";
import {
  RestoreConversation,
  StopQuestion,
  RetrieveQuestion,
  SubmitQuestion,
} from "../src/features/genie/commands";
import { History, type Turn } from "../src/features/genie/model";
import { apiLayer } from "./app-fixture";

const TurnHistory = Html.component({
  name: "TurnHistory",
  model: Schema.Null,
  message: Schema.Never,
  reads: { conversation: Conversation },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.output.children(JSON.stringify(h.reads.conversation.model.turns)),
});

const readTurns = Schema.decodeUnknownSync(Schema.fromJsonString(History));

const Polling = Html.component({
  name: "Polling",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    Conversation(h, {
      props: {
        mobile: false,
        filters: {},
        fallback: { page: "genie", title: "Genie" },
      },
      view: (parts) =>
        h.main.children(
          parts.trigger(h.button).children("Ask Genie"),
          ConversationSurface(h, { props: { visible: true } }),
          TurnHistory(h, {}),
        ),
    }),
});

const mountConversation = Effect.fnUntraced(function* (
  turns: readonly Turn[],
  httpClient: HttpClient.HttpClient,
) {
  const page = yield* HtmlPlay.make(Polling, {}).pipe(
    Effect.provide([
      TestGlobalEvents.layer,
      TestHtmlHost.layer(),
      RestoreConversation.toLayer(() =>
        Effect.succeed(M.RestoredConversation({ turns, persistenceError: "" })),
      ),
      StopQuestion.layer,
      RetrieveQuestion.toLayer(() => Effect.never),
      SubmitQuestion.toLayer(() =>
        Effect.die("Unexpected submission while restoring Genie"),
      ),
    ]),
    Effect.provide(apiLayer),
    Effect.provideService(HttpClient.HttpClient, httpClient),
  );
  return {
    page,
    turns: () =>
      readTurns(Locator.textOf(page.root.get(Locator.tag("output")))),
  };
});

test("the turn deadline aborts an in-flight Genie poll and pauses once", async () => {
  const operation = { conversationId: "conversation", messageId: "message" };
  const target = { id: "turn", operation };
  const restored: readonly Turn[] = [
    { ...target, question: "Chat question", state: "waiting" },
  ];

  await Effect.runPromise(
    Effect.gen(function* () {
      const firstStarted = yield* Latch.make();
      const stalled = yield* Deferred.make<AbortSignal>();
      let calls = 0;
      const httpClient = HttpClient.make((request, _url, signal) =>
        Effect.gen(function* () {
          if (++calls === 1) {
            yield* firstStarted.open;
            yield* Effect.sleep("119 seconds");
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                ...operation,
                state: "pending",
                status: "EXECUTING_QUERY",
              }),
            );
          }
          yield* Deferred.succeed(stalled, signal);
          return yield* Effect.never;
        }),
      );
      const root = yield* mountConversation(restored, httpClient);

      yield* firstStarted.await;
      yield* TestClock.adjust("120 seconds");
      const signal = yield* Deferred.await(stalled);
      yield* TestClock.adjust("59 seconds");
      assert.equal(signal.aborted, false);
      yield* TestClock.adjust("1 second");
      assert.equal(signal.aborted, true);
      yield* TestHost.settle;
      assert.deepEqual(root.turns(), [
        {
          ...target,
          question: "Chat question",
          state: "paused",
          stage: "waiting",
          error:
            "Genie is taking longer than expected. Resume waiting for this answer.",
        },
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provide(TestClock.layer()),
    ),
  );
});

test("finishing one restored Genie wait preserves the others' polling cadence", async () => {
  const ids = ["first", "second"];
  const restored: readonly Turn[] = ids.map((id) => ({
    id,
    question: id,
    state: "waiting",
    operation: { conversationId: "conversation", messageId: id },
  }));
  const secondStarted = Latch.makeUnsafe();
  let secondPolls = 0;
  const httpClient = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const messageId = url.pathname.split("/").at(-1);
      assert.ok(messageId === "first" || messageId === "second");
      if (messageId === "first") {
        yield* secondStarted.await;
      } else {
        secondPolls++;
        yield* secondStarted.open;
      }
      const pending = messageId === "second" && secondPolls === 1;
      return HttpClientResponse.fromWeb(
        request,
        Response.json({
          conversationId: "conversation",
          messageId,
          state: pending ? "pending" : "completed",
          status: pending ? "EXECUTING_QUERY" : "COMPLETED",
        }),
      );
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const root = yield* mountConversation(restored, httpClient);
      assert.equal(root.turns()[0]?.state, "retrieving");
      yield* TestClock.adjust("500 millis");
      assert.equal(secondPolls, 1);
      yield* TestClock.adjust("500 millis");
      yield* TestHost.settle;
      assert.equal(secondPolls, 2);
      assert.deepEqual(
        root.turns().map(({ state }) => state),
        ["retrieving", "retrieving"],
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provide(TestClock.layer()),
    ),
  );
});

test(
  "stopping an Agent turn leaves another restored turn's deadline intact",
  { timeout: 10_000 },
  async () => {
    const agent = {
      conversationId: "conversation",
      messageId: "agent",
      mode: "agent" as const,
    };
    const chat = { conversationId: "conversation", messageId: "chat" };
    const restored: readonly Turn[] = [
      {
        id: "agent",
        question: "Agent question",
        state: "waiting",
        operation: agent,
      },
      {
        id: "chat",
        question: "Chat question",
        state: "waiting",
        operation: chat,
      },
    ];

    const started = Latch.makeUnsafe();
    let agentSignal: AbortSignal | undefined;
    const resume = Latch.makeUnsafe();
    const httpClient = HttpClient.make((request, url, signal) =>
      Effect.gen(function* () {
        if (url.pathname.endsWith("/cancel")) {
          yield* resume.await;
          return HttpClientResponse.fromWeb(
            request,
            Response.json({ ...agent, state: "pending", status: "pending" }),
          );
        }
        if (url.pathname.endsWith("/agent")) {
          if (started.isOpen()) {
            agentSignal = signal;
            return yield* Effect.never;
          }
          yield* started.open;
          yield* Effect.sleep("90 seconds");
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              ...agent,
              state: "pending",
              status: "pending",
            }),
          );
        }
        assert.ok(url.pathname.endsWith("/chat"));
        yield* Effect.sleep("110 seconds");
        return HttpClientResponse.fromWeb(
          request,
          Response.json({
            ...chat,
            state: "pending",
            status: "EXECUTING_QUERY",
          }),
        );
      }),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const root = yield* mountConversation(restored, httpClient);
        yield* started.await;
        yield* TestClock.adjust("170 seconds");
        assert.equal(agentSignal?.aborted, false);
        yield* root.page.click(
          HtmlLocator.role("button", { name: "Ask Genie" }),
        );
        yield* root.page.click(
          HtmlLocator.role("button", { name: "Stop pending answer" }),
        );
        yield* TestClock.adjust("5 seconds");
        const stopped = root.turns()[0];
        assert.equal(stopped?.state, "stopping");
        const abortedOnStop = agentSignal?.aborted;
        yield* resume.open;
        yield* TestHost.settle;
        assert.equal(root.turns()[0]?.state, "waiting");
        yield* TestClock.adjust("5 seconds");

        assert.equal(
          root.turns()[1]?.state,
          "paused",
          "Chat must pause at its original deadline",
        );
        assert.equal(
          abortedOnStop,
          true,
          "Stopping must abort the in-flight Agent poll",
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(TestHost.layer()),
        Effect.provide(TestClock.layer()),
      ),
    );
  },
);

for (const becomesVisible of [true, false]) {
  test(
    becomesVisible
      ? "Agent polling retrieves a turn that becomes visible within its grace period"
      : "Agent polling pauses a turn that remains unresolved for 30 seconds",
    { timeout: 10_000 },
    async () => {
      const operation = {
        conversationId: "conversation",
        messageId: "response",
        mode: "agent" as const,
      };
      const restored: readonly Turn[] = [
        {
          id: "turn",
          question: "Agent question",
          state: "waiting",
          operation,
        },
      ];
      const firstRead = Latch.makeUnsafe();
      let visible = false;
      const httpClient = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* firstRead.open;
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              ...operation,
              state: visible ? "completed" : "unresolved",
              status: visible ? "completed" : "RESPONSE_NOT_VISIBLE",
            }),
          );
        }),
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const root = yield* mountConversation(restored, httpClient);
          yield* firstRead.await;
          for (let seconds = 0; seconds < 25; seconds += 5) {
            yield* TestClock.adjust("5 seconds");
            yield* TestHost.settle;
          }
          assert.equal(root.turns()[0]?.state, "waiting");

          visible = becomesVisible;
          yield* TestClock.adjust("5 seconds");
          yield* TestHost.settle;
          const turn = root.turns()[0];
          assert.ok(turn && "operation" in turn);
          assert.deepEqual(turn.operation, operation);
          if (becomesVisible) {
            assert.equal(turn.state, "retrieving");
          } else {
            assert.equal(turn.state, "paused");
            assert.equal(turn.stage, "waiting");
          }
        }).pipe(
          Effect.scoped,
          Effect.provide(TestHost.layer()),
          Effect.provide(TestClock.layer()),
        ),
      );
    },
  );
}
