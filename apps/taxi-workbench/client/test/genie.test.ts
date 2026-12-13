import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { Story } from "effect/ui/testing";
import {
  RestoreConversation,
  SubmitQuestion,
  PersistConversation,
  RetrieveQuestion,
} from "../src/features/genie/commands";
import { Events, Message } from "../src/features/genie/messages";
import { Conversation } from "../src/features/genie/conversation";
import { type ConversationProps, type Turn } from "../src/features/genie/model";

const props: ConversationProps = {
  mobile: false,
  filters: { zip: "10001" },
  fallback: { page: "overview", title: "Trip overview" },
};

function restoredConversation(turns: readonly Turn[] = []) {
  return Effect.map(Story.make(Conversation, props), (story) =>
    story.resolve(
      RestoreConversation,
      Message.RestoredConversation({ turns, persistenceError: "" }),
    ),
  );
}

const persisted = Message.Persisted({ error: "" });
const operation = { conversationId: "conversation", messageId: "message" };

function acceptQuestion(story: Story.Steps<typeof Conversation>, turn: Turn) {
  const waiting = { ...turn, state: "waiting" as const, operation };
  story
    .resolve(SubmitQuestion, Message.ChangedTurn({ turn: waiting }))
    .resolve(PersistConversation, persisted);
}

test("closing Genie retains the question draft", () =>
  Effect.gen(function* () {
    const story = yield* restoredConversation();
    story
      .send(Message.OpenGenie({ context: null, question: "Explain" }))
      .emitted(Events.Opened())
      .send(Message.CloseGenie());
    assert.equal(story.model.panel, null);
    assert.equal(story.model.genieDraft, "Explain");
  }).pipe(Effect.scoped, Effect.runSync));

test("Genie resumes restored reads without replaying conversation submissions", () =>
  Effect.gen(function* () {
    const retrieving = {
      id: "retrieving",
      question: "Second",
      state: "retrieving" as const,
      operation,
    };
    const story = yield* restoredConversation([
      { id: "waiting", question: "First", state: "waiting", operation },
      retrieving,
      {
        id: "unknown",
        question: "Third",
        state: "submission-unknown",
        error: "Response lost",
      },
    ]);
    story.expectExact(RetrieveQuestion.make({ turn: retrieving }));

    assert.equal(story.model.turns.length, 3);
    story
      .resolve(
        RetrieveQuestion,
        Message.ChangedTurn({
          turn: {
            id: retrieving.id,
            question: retrieving.question,
            state: "complete",
            reply: { ...operation, text: "Recovered answer", queries: [] },
          },
        }),
      )
      .resolve(PersistConversation, persisted);
    assert.equal(story.model.turns[1]?.state, "complete");
  }).pipe(Effect.scoped, Effect.runSync));

test("sending freezes the chart and filters before navigation and preserves the next draft", () =>
  Effect.gen(function* () {
    const story = yield* restoredConversation();
    const context = {
      page: "overview" as const,
      title: "Pinned fare chart",
      data: "[]",
    };
    const snapshot = {
      question: "Explain these fares",
      filters: { zip: "10001" },
      context,
    };
    story
      .send(Message.OpenGenie({ context, question: null }))
      .emitted(Events.Opened())
      .send(Message.SendQuestion({ question: snapshot.question }));
    const turn = story.model.turns[0];
    assert.equal(turn?.state, "submitting");
    assert.deepEqual(turn, { ...snapshot, id: turn.id, state: "submitting" });
    const persist = PersistConversation.make({ turns: [turn] });
    const submit = SubmitQuestion.make({ turn, conversation: null });
    story
      .expectExact(persist, submit)
      .resolve(persist, persisted)
      .keepPending(submit)
      .send(Message.GenieDraft({ value: "Next question" }))
      .props({
        ...props,
        filters: { zip: "10002" },
        fallback: { page: "trips", title: "Trip records" },
      })
      .send(Message.DisplayedContext({ displayed: null }))
      .expectExact(submit);
    acceptQuestion(story, turn);
    assert.equal(story.model.genieDraft, "Next question");
  }).pipe(Effect.scoped, Effect.runSync));

test("a new conversation waits for the saved history to clear", () =>
  Effect.gen(function* () {
    for (const error of ["", "Conversation recovery could not be saved."]) {
      const turns = [
        {
          id: "turn-1",
          question: "Previous question",
          state: "complete" as const,
          reply: {
            conversationId: "previous-conversation",
            messageId: "previous-message",
            text: "Previous answer",
            queries: [],
          },
        },
      ];
      const persist = PersistConversation.make({ turns: [] });
      const story = yield* restoredConversation(turns);
      story.send(Message.NewConversation()).expectExact(persist);
      assert.deepEqual(story.model.turns, turns);

      story
        .keepPending(persist)
        .send(Message.SendQuestion({ question: "Next question" }))
        .expectExact(persist)
        .resolve(persist, Message.Persisted({ error }));
      assert.deepEqual(story.model.turns, []);
      assert.equal(
        story.model.persistenceError,
        error
          ? "Genie couldn’t clear the saved conversation. Reloading this tab may restore it."
          : "",
      );

      story.send(Message.SendQuestion({ question: "Next question" }));
      const turn = story.model.turns[0];
      assert.ok(turn);
      story.expectExact(
        PersistConversation.make({ turns: [turn] }),
        SubmitQuestion.make({ turn, conversation: null }),
      );
      story.resolve(PersistConversation, persisted);
      acceptQuestion(story, turn);
    }
  }).pipe(Effect.scoped, Effect.runSync));
