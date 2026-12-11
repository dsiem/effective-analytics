import { Html } from "effect/ui/html";
import { TestHost } from "effect/ui/testing";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, Deferred, Effect, Latch, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import * as TestClock from "effect/testing/TestClock";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Message as M, Events } from "../src/features/genie/messages";
import { ConversationProps, init, Model } from "../src/features/genie/model";
import { subscriptions } from "../src/features/genie/subscription";
import {
  restoreConversation,
  updateConversation,
} from "../src/features/genie/update";
import { ApiClient } from "../src/lib/api-client";

const Polling = Html.component({
  name: "Polling",
  props: Schema.Struct({ ...ConversationProps.fields, initial: Model }),
  model: Model,
  message: M,
  events: Events,
}).make({
  init: ($) => $.props.initial,
  update: ($, message) => $.set(updateConversation($, message).model),
  subscriptions: ({ model }) => subscriptions(model),
  view: (h) => h.div(),
});

test("the turn deadline aborts an in-flight Genie poll and pauses once", async () => {
  const operation = { conversationId: "conversation", messageId: "message" };
  const target = { id: "turn", operation };
  const restored = restoreConversation(
    init(),
    M.RestoredConversation({
      turns: [{ ...target, question: "Chat question", state: "waiting" }],
      persistenceError: "",
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const firstStarted = yield* Latch.make();
      const stalled = yield* Deferred.make<AbortSignal>();
      let calls = 0;
      const httpClient = HttpClient.withScope(
        HttpClient.make((request, _url, signal) =>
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
        ),
      );
      const root = yield* TestHost.mount(Polling, {
        initial: restored,
        mobile: false,
        filters: {},
        fallback: { page: "genie", title: "Genie" },
      }).pipe(
        Effect.provideServiceEffect(
          ApiClient,
          HttpApiClient.makeWith(AppApi, {
            httpClient,
            baseUrl: "http://fixture.test",
          }),
        ),
      );
      yield* TestHost.settle;

      yield* firstStarted.await;
      yield* TestClock.adjust("120 seconds");
      const signal = yield* Deferred.await(stalled);
      yield* TestClock.adjust("59 seconds");
      assert.equal(signal.aborted, false);
      yield* TestClock.adjust("1 second");
      assert.equal(signal.aborted, true);
      yield* TestHost.settle;
      assert.deepEqual(root.model()?.turns, [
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
  const restored = restoreConversation(
    init(),
    M.RestoredConversation({
      turns: ids.map((id) => ({
        id,
        question: id,
        state: "waiting",
        operation: { conversationId: "conversation", messageId: id },
      })),
      persistenceError: "",
    }),
  );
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
      const root = yield* TestHost.mount(Polling, {
        initial: restored,
        mobile: false,
        filters: {},
        fallback: { page: "genie", title: "Genie" },
      });
      yield* TestHost.settle;
      assert.equal(root.model()?.turns[0]?.state, "retrieving");
      yield* TestClock.adjust("500 millis");
      assert.equal(secondPolls, 1);
      yield* TestClock.adjust("500 millis");
      yield* TestHost.settle;
      assert.equal(secondPolls, 2);
      assert.deepEqual(
        root.model()?.turns.map(({ state }) => state),
        ["retrieving", "retrieving"],
      );
    }).pipe(
      Effect.provideServiceEffect(
        ApiClient,
        HttpApiClient.makeWith(AppApi, {
          httpClient,
          baseUrl: "http://fixture.test",
        }),
      ),
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provide(TestClock.layer()),
    ),
  );
});

test(
  "stopping an Agent turn leaves another restored turn's deadline intact",
  { timeout: 2000 },
  async () => {
    const agent = {
      conversationId: "conversation",
      messageId: "agent",
      mode: "agent" as const,
    };
    const chat = { conversationId: "conversation", messageId: "chat" };
    const restored = restoreConversation(
      init(),
      M.RestoredConversation({
        turns: [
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
        ],
        persistenceError: "",
      }),
    );

    const started = Latch.makeUnsafe();
    let agentSignal: AbortSignal | undefined;
    const httpClient = HttpClient.withScope(
      HttpClient.make((request, url, signal) =>
        Effect.gen(function* () {
          if (url.pathname.endsWith("/agent")) {
            yield* started.open;
            if ((yield* Clock.currentTimeMillis) >= 165_000) {
              agentSignal = signal;
              return yield* Effect.never;
            }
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
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              ...chat,
              state: "pending",
              status: "EXECUTING_QUERY",
            }),
          );
        }),
      ),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const root = yield* TestHost.mount(Polling, {
          initial: restored,
          mobile: false,
          filters: {},
          fallback: { page: "genie", title: "Genie" },
        });
        const dispatch = (message: typeof M.Type) =>
          Effect.sync(() => root.send(message)).pipe(
            Effect.andThen(TestHost.settle),
          );
        yield* TestHost.settle;
        yield* started.await;
        yield* TestClock.adjust("170 seconds");
        yield* dispatch(M.StopTurn({ id: "agent" }));
        yield* TestClock.adjust("5 seconds");
        const stopped = root.model()?.turns[0];
        assert.equal(stopped?.state, "stopping");
        const abortedOnStop = agentSignal?.aborted;
        yield* dispatch(
          M.ChangedTurn({
            turn: {
              id: "agent",
              question: "Agent question",
              state: "waiting",
              operation: agent,
            },
          }),
        );
        yield* TestClock.adjust("5 seconds");

        assert.equal(
          root.model()?.turns[1]?.state,
          "paused",
          "Chat must pause at its original deadline",
        );
        assert.equal(
          abortedOnStop,
          true,
          "Stopping must abort the in-flight Agent poll",
        );
      }).pipe(
        Effect.provideServiceEffect(
          ApiClient,
          HttpApiClient.makeWith(AppApi, {
            httpClient,
            baseUrl: "http://fixture.test",
          }),
        ),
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
    { timeout: 2000 },
    async () => {
      const operation = {
        conversationId: "conversation",
        messageId: "response",
        mode: "agent" as const,
      };
      const restored = restoreConversation(
        init(),
        M.RestoredConversation({
          turns: [
            {
              id: "turn",
              question: "Agent question",
              state: "waiting",
              operation,
            },
          ],
          persistenceError: "",
        }),
      );
      const firstRead = Latch.makeUnsafe();
      let visible = false;
      const httpClient = HttpClient.make((request) =>
        Effect.gen(function* () {
          const response = HttpClientResponse.fromWeb(request, new Response());
          const data = new TextEncoder().encode(
            JSON.stringify({
              ...operation,
              state: visible ? "completed" : "unresolved",
              status: visible ? "completed" : "RESPONSE_NOT_VISIBLE",
            }),
          );
          yield* firstRead.open;
          return Object.defineProperty(response, "arrayBuffer", {
            value: Effect.succeed(data.buffer),
          });
        }),
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const root = yield* TestHost.mount(Polling, {
            initial: restored,
            mobile: false,
            filters: {},
            fallback: { page: "genie", title: "Genie" },
          });
          yield* TestHost.settle;
          yield* firstRead.await;
          yield* TestClock.adjust("25 seconds");
          assert.equal(root.model()?.turns[0]?.state, "waiting");

          visible = becomesVisible;
          yield* TestClock.adjust("5 seconds");
          yield* TestHost.settle;
          const turn = root.model()?.turns[0];
          assert.ok(turn && "operation" in turn);
          assert.deepEqual(turn.operation, operation);
          if (becomesVisible) {
            assert.equal(turn.state, "retrieving");
          } else {
            assert.equal(turn.state, "paused");
            assert.equal(turn.stage, "waiting");
          }
        }).pipe(
          Effect.provideServiceEffect(
            ApiClient,
            HttpApiClient.makeWith(AppApi, {
              httpClient,
              baseUrl: "http://fixture.test",
            }),
          ),
          Effect.scoped,
          Effect.provide(TestHost.layer()),
          Effect.provide(TestClock.layer()),
        ),
      );
    },
  );
}
