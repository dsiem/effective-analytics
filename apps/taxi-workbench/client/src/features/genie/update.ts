import { Command, type Component } from "effect/ui";
import type { GenieMode } from "@effective-analytics/taxi-contracts/genie";
import { Equal, Option } from "effect";
import * as Commands from "./commands";
import { Events, Message } from "./messages";
import {
  busy,
  type ConversationProps,
  type Model,
  stoppableOperation,
  type Turn,
  turnBase,
} from "./model";

type Update = Component.Update<
  Model,
  Message,
  typeof Events.Type,
  ConversationProps
>;
export function pageContext(
  props: ConversationProps,
  displayed: Model["displayed"],
) {
  return displayed &&
    Equal.equals(displayed.filters, props.filters) &&
    displayed.context.page === props.fallback.page
    ? displayed.context
    : props.fallback;
}

export function restoreConversation(
  model: Model,
  { turns, persistenceError }: ReturnType<typeof Message.RestoredConversation>,
): Model {
  return {
    ...model,
    turns,
    persistenceError,
    genieMode: turns.at(-1)?.mode ?? "chat",
  };
}

export function updateConversation($: Update, message: Message) {
  const model = $.model;
  const { panel } = model;
  switch (message._tag) {
    case "DisplayedContext":
      return $.evolve({
        displayed: message.displayed,
        genieSelection: Option.none(),
      });
    case "RestoredConversation":
      return $.set(restoreConversation(model, message)).run(
        ...message.turns.flatMap((turn) =>
          turn.state === "retrieving"
            ? [Commands.RetrieveQuestion.make({ turn })]
            : [],
        ),
      );
    case "OpenGenie":
      return $.evolve({
        panel: { expanded: panel?.expanded ?? false, result: null },
        genieSelection: message.context
          ? Option.some(message.context)
          : model.genieSelection,
        genieDraft: message.question ?? model.genieDraft,
      }).emit(Events.Opened());
    case "ShowResult":
      if (!panel) return $;
      return $.evolve({
        panel: {
          ...panel,
          result:
            message.id === null
              ? null
              : { id: message.id, page: $.props.fallback.page },
        },
      });
    case "DismissGenie":
      return $.evolve({
        panel: panel?.result ? { ...panel, result: null } : null,
      });
    case "CloseGenie":
      return $.evolve({ panel: null });
    case "ExpandGenie":
      return panel
        ? $.evolve({ panel: { ...panel, expanded: !panel.expanded } })
        : $;
    case "ClearSelection":
      return $.evolve({ genieSelection: Option.none() });
    case "GenieDraft":
      return $.evolve({ genieDraft: message.value });
    case "SetGenieMode":
      return $.evolve({ genieMode: message.mode });
    case "EditQuestion":
      return $.evolve({ genieDraft: message.question });
    case "SubmittedQuestion":
    case "SendQuestion": {
      const question = (
        message._tag === "SendQuestion" ? message.question : model.genieDraft
      ).trim();
      const filters = $.props.filters;
      if (!question || !filters || busy(model)) return $;
      const turn = {
        id: nextTurnId(model.turns),
        state: "submitting" as const,
        question,
        filters,
        context: Option.getOrElse(model.genieSelection, () =>
          pageContext($.props, model.displayed),
        ),
        ...(model.genieMode === "agent" ? { mode: model.genieMode } : {}),
      };
      const turns = [...model.turns, turn];
      return $.evolve({ turns, genieDraft: "" }).run(
        Commands.PersistConversation.make({ turns }),
        Commands.SubmitQuestion.make({
          turn,
          conversation: conversationFor(model.turns, turn.mode ?? "chat"),
        }),
      );
    }
    case "ChangedTurn": {
      const current = model.turns.find((turn) => turn.id === message.turn.id);
      return current ? changeTurn($, current, message.turn) : $;
    }
    case "PolledQuestion": {
      const turn = model.turns.find((turn) => turn.id === message.id);
      if (
        turn?.state !== "waiting" ||
        turn.operation.conversationId !== message.operation.conversationId ||
        turn.operation.messageId !== message.operation.messageId
      )
        return $;
      const { outcome } = message;
      if (outcome.state === "waiting")
        return $.evolve({
          turns: model.turns.map((current) =>
            current.id === turn.id
              ? { ...turn, phase: outcome.phase }
              : current,
          ),
        });
      return changeTurn($, turn, {
        ...turnBase(turn),
        operation: turn.operation,
        ...outcome,
      });
    }
    case "StopTurn": {
      if (model.clearingConversation) return $;
      const turn = model.turns.find((turn) => turn.id === message.id);
      const operation = turn && stoppableOperation(turn);
      if (!turn || !operation) return $;
      const stopping = {
        ...turnBase(turn),
        operation,
        state: "stopping" as const,
      };
      return changeTurn($, turn, stopping).run(
        Commands.StopQuestion.make({ turn: stopping }),
      );
    }
    case "ResumeTurn": {
      if (busy(model)) return $;
      const turn = model.turns.find((turn) => turn.id === message.id);
      return turn?.state === "paused"
        ? changeTurn($, turn, {
            ...turnBase(turn),
            operation: turn.operation,
            state: turn.stage,
          })
        : $;
    }
    case "RetryInChat": {
      if (busy(model)) return $;
      const original = model.turns.find((turn) => turn.id === message.id);
      if (original?.state !== "agent-mode-unavailable") return $;
      const turn = {
        ...turnBase(original),
        mode: "chat" as const,
        state: "submitting" as const,
      };
      const turns = [
        ...model.turns.filter((item) => item.id !== original.id),
        turn,
      ];
      return $.evolve({ turns, genieMode: "chat" }).run(
        Commands.PersistConversation.make({ turns }),
        Commands.SubmitQuestion.make({
          turn,
          conversation: conversationFor(model.turns, "chat"),
        }),
      );
    }
    case "NewConversation":
      return busy(model)
        ? $
        : $.evolve({ clearingConversation: true }).run(
            Commands.PersistConversation.make({ turns: [] }).pipe(
              Command.map(({ error }) =>
                Message.ClearedConversation({
                  error: error
                    ? "Genie couldn’t clear the saved conversation. Reloading this tab may restore it."
                    : "",
                }),
              ),
            ),
          );
    case "ClearedConversation":
      return $.evolve({
        turns: [],
        panel: panel && { ...panel, result: null },
        clipboard: null,
        clearingConversation: false,
        persistenceError: message.error,
      });
    case "Persisted":
      return $.evolve({ persistenceError: message.error });
    case "CopySql":
      return $.run(Commands.CopySql.make({ id: message.id, sql: message.sql }));
    case "CopiedSql":
      return $.evolve({ clipboard: message.outcome });
  }
}

function nextTurnId(turns: readonly Turn[]) {
  let next = turns.length + 1;
  while (turns.some((turn) => turn.id === `turn-${next}`)) next++;
  return `turn-${next}`;
}

function conversationFor(turns: ReadonlyArray<Turn>, mode: GenieMode) {
  const previous = turns.findLast(
    (turn) =>
      ("operation" in turn || turn.state === "complete") &&
      (turn.mode ?? "chat") === mode,
  );
  return previous && "operation" in previous
    ? previous.operation
    : previous?.state === "complete"
      ? {
          conversationId: previous.reply.conversationId,
          messageId: previous.reply.messageId,
          ...(previous.reply.mode ? { mode: previous.reply.mode } : {}),
          ...(previous.reply.grant ? { grant: previous.reply.grant } : {}),
        }
      : null;
}

function changeTurn($: Update, current: Turn, next: Turn) {
  const model = $.model;
  const turns = model.turns.map((turn) => (turn.id === next.id ? next : turn));
  const step = $.evolve({ turns }).run(
    Commands.PersistConversation.make({ turns }),
  );
  return next.state === "retrieving" && current.state !== "retrieving"
    ? step.run(Commands.RetrieveQuestion.make({ turn: next }))
    : step;
}
