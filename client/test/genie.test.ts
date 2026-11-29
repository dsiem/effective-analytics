import assert from "node:assert/strict";
import { test } from "node:test";
import { Html } from "@effect/ui/html";
import { Story } from "@effect/ui/testing";
import {
  SubmitQuestion,
  PersistConversation,
  RetrieveQuestion,
} from "../src/features/genie/commands";
import { Events, Message } from "../src/features/genie/messages";
import { ConversationProps, init, Model } from "../src/features/genie/model";
import { updateConversation } from "../src/features/genie/update";

const Genie = Html.component({
  name: "ConversationScenario",
  model: Model,
  props: ConversationProps,
  message: Message,
  events: Events,
}).make({ init, update: updateConversation, view: (h) => h.div() });
const props: ConversationProps = {
  mobile: false,
  filters: { zip: "10001" },
  fallback: { page: "overview", title: "Trip overview" },
};

test("closing Genie retains the question draft", () => {
  const scene = Story.start(Genie, props);
  scene
    .send(Message.OpenGenie({ context: null, question: "Explain" }))
    .emitted(Events.Opened())
    .send(Message.CloseGenie());
  assert.equal(scene.model.genieOpen, false);
  assert.equal(scene.model.genieDraft, "Explain");
});

test("Genie resumes restored reads without replaying conversation submissions", () => {
  const scene = Story.start(Genie, props);
  const operation = { conversationId: "conversation", messageId: "message" };
  const retrieving = {
    id: "retrieving",
    question: "Second",
    state: "retrieving" as const,
    operation,
  };
  scene
    .send(
      Message.RestoredConversation({
        turns: [
          { id: "waiting", question: "First", state: "waiting", operation },
          retrieving,
          {
            id: "unknown",
            question: "Third",
            state: "submission-unknown",
            error: "Response lost",
          },
        ],
        persistenceError: "",
      }),
    )
    .expectExact(RetrieveQuestion.make({ turn: retrieving }));
  assert.equal(scene.model.turns.length, 3);
});

test("sending freezes the chart and filters before navigation and preserves the next draft", () => {
  const scene = Story.start(Genie, props);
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
  scene
    .send(Message.OpenGenie({ context, question: null }))
    .emitted(Events.Opened())
    .send(Message.SendQuestion({ question: snapshot.question }));
  const turn = scene.model.turns[0];
  assert.ok(turn);
  assert.deepEqual(turn, { ...snapshot, id: turn.id, state: "submitting" });
  const persist = PersistConversation.make({ turns: [turn] });
  const submit = SubmitQuestion.make({ turn, conversation: null });
  scene
    .expectExact(persist, submit)
    .resolve(persist, Message.Persisted({ error: "" }))
    .keepPending(submit)
    .send(Message.GenieDraft({ value: "Next question" }))
    .props({
      ...props,
      filters: { zip: "10002" },
      fallback: { page: "trips", title: "Trip records" },
    })
    .send(Message.DisplayedContext({ displayed: null }))
    .expectExact(submit);
  assert.equal(scene.model.genieDraft, "Next question");
});

test("a new conversation waits for the saved history to clear", () => {
  for (const error of ["", "Conversation recovery could not be saved."]) {
    const scene = Story.start(Genie, props);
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
    scene
      .send(Message.RestoredConversation({ turns, persistenceError: "" }))
      .send(Message.NewConversation())
      .expectExact(persist);
    assert.deepEqual(scene.model.turns, turns);

    scene
      .keepPending(persist)
      .send(Message.SendQuestion({ question: "Next question" }))
      .expectExact(persist)
      .resolve(persist, Message.Persisted({ error }));
    assert.deepEqual(scene.model.turns, []);
    assert.equal(
      scene.model.persistenceError,
      error
        ? "Genie couldn’t clear the saved conversation. Reloading this tab may restore it."
        : "",
    );

    scene.send(Message.SendQuestion({ question: "Next question" }));
    const turn = scene.model.turns[0];
    assert.ok(turn);
    scene.expectExact(
      PersistConversation.make({ turns: [turn] }),
      SubmitQuestion.make({ turn, conversation: null }),
    );
  }
});
