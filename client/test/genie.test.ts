import assert from "node:assert/strict";
import { test } from "node:test";
import { Dialog } from "@foldkit/ui";
import { Message as GenieMessage } from "../src/features/genie/messages";
import * as Genie from "../src/features/genie/model";
import { presentGenie, updateGenie } from "../src/features/genie/update";

test("Genie owns its modal presentation without discarding the conversation on resize", () => {
  const context = {
    filters: {},
    context: { page: "trips" as const, title: "Trips" },
  };
  const opened = updateGenie(
    Genie.init(),
    GenieMessage.OpenGenie({ context: null, question: "Explain" }),
    context,
  );
  const mobile = presentGenie(opened.model, true);
  assert.equal(mobile.model.helperDialog.isOpen, true);
  const desktop = presentGenie(mobile.model, false);
  assert.equal(desktop.model.helperDialog.isOpen, false);
  assert.equal(desktop.model.genieOpen, true);
  assert.equal(desktop.model.genieDraft, "Explain");
  const remounted = presentGenie(desktop.model, true);
  const closed = updateGenie(
    remounted.model,
    GenieMessage.GotGenieDialogMessage({
      message: Dialog.Message.RequestedClose(),
    }),
    context,
  );
  assert.equal(closed.model.genieOpen, false);
  assert.equal(closed.model.helperDialog.isOpen, false);
});

test("Genie resumes restored reads without replaying conversation submissions", () => {
  const context = {
    filters: {},
    context: { page: "genie" as const, title: "Analysis" },
  };
  const operation = { conversationId: "conversation", messageId: "message" };
  const restored = updateGenie(
    Genie.init(),
    GenieMessage.RestoredConversation({
      turns: [
        { id: "waiting", question: "First", state: "waiting", operation },
        {
          id: "retrieving",
          question: "Second",
          state: "retrieving",
          operation,
        },
        {
          id: "unknown",
          question: "Third",
          state: "submission-unknown",
          error: "Response lost",
        },
      ],
      persistenceError: "",
    }),
    context,
  );
  assert.equal(restored.model.turns.length, 3);
  assert.deepEqual(
    restored.commands?.map((command) => command.name),
    ["RetrieveQuestion"],
  );
});
