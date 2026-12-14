import { resultFocus } from "./focus";
import { answerResult } from "./result-view";
import { Lexer } from "marked";
import type { GenieContext } from "@effective-analytics/taxi-contracts/genie";
import { filterSummary } from "../../domain/filter-summary";
import { icon } from "@effective-analytics/ui-controls";
import { alert, button, type Child } from "../../ui/primitives";
import { markdown } from "./markdown-view";
import { type Model, resultId, stoppableOperation, type Turn } from "./model";
import type { Html } from "effect/ui/html";
import { type Action, Message as M } from "./messages";

type H = Html.H<Action>;

type AnswerModel = Pick<Model, "clipboard" | "panel">;

const questions = {
  overview: [
    "Explain the main patterns in this view.",
    "Compare weekday and weekend trip activity.",
    "Which pickup hours have the highest average fare?",
  ],
  patterns: [
    "How does the average fare for the selected trips compare with all matching trips?",
    "Which pickup hours are most common in this selection?",
    "Which routes account for the most revenue in this selection?",
  ],
  trips: [
    "How many trips were there in total?",
    "Which trips had unusually high fares?",
    "Compare average fare by trip distance.",
  ],
  map: [
    "Explain the spatial pattern in this view.",
    "Compare the busiest areas shown here.",
    "Which areas have the highest average fare?",
  ],
  "saved-filters": [
    "Summarize trip activity for the current filters.",
    "Compare weekday and weekend fares.",
  ],
  genie: [
    "Which pickup ZIP codes have the most trips?",
    "How does the average fare change by hour of day?",
    "Show total trips and fare revenue by month.",
  ],
};
function answer(
  h: H,
  model: AnswerModel,
  turn: Extract<Turn, { state: "complete" }>,
): Child<Action>[] {
  const { reply } = turn;
  const { warning } = reply;
  const showMarkdown =
    warning === undefined ||
    reply.text.trim().length > 0 ||
    reply.queries.length > 0;
  return [
    ...(showMarkdown
      ? [
          h.div
            .class("markdown")
            .children(markdown(h, Lexer.lex(reply.text || "Query results"))),
        ]
      : []),
    ...(warning === undefined
      ? []
      : [
          h.p
            .class("wb-muted text-sm")
            .attr("role", "status")
            .children(
              warning.count === 1
                ? "Genie returned an attachment this app can’t display."
                : `Genie returned ${warning.count} attachments this app can’t display.`,
            ),
        ]),
    ...reply.queries.map((result, index) =>
      answerResult(h, model, { reply, result, id: resultId(turn.id, index) }),
    ),
  ];
}

function suggestions(h: H, page: GenieContext["page"]) {
  return h.div.class("genie-welcome").children(
    h.h3.class("text-lg font-semibold").children("What caught your eye?"),
    h.p
      .class("wb-muted text-sm leading-6 mt-2 mb-5")
      .children(
        page === "trips"
          ? "Ask about all matching trips, including those outside the table preview."
          : "Explain what you’re seeing or ask Genie to run another analysis.",
      ),
    h.div.class("space-y-2 mb-5").children(
      questions[page].map((question) =>
        button(h, {
          label: h.span
            .class("flex w-full items-center justify-between gap-3")
            .children(h.span.children(question), icon(h, "arrow-up-right")),
          onClick: M.SendQuestion({ question }),
          className: " suggestion",
        }),
      ),
    ),
  );
}

export function turnProgress(turn: Turn) {
  switch (turn.state) {
    case "submitting":
      return "Sending your question…";
    case "waiting": {
      if (turn.operation.mode !== "agent") return "Processing query…";
      const phases = {
        analyzing: "Analyzing your question…",
        "running-sql": "Running SQL…",
        "preparing-report": "Preparing the report…",
      };
      return turn.phase ? phases[turn.phase] : "Waiting for Agent response…";
    }
    case "stopping":
      return "Stopping Agent response…";
    case "retrieving":
      return turn.operation.mode === "agent"
        ? "Loading Agent report…"
        : "Loading query results…";
  }
}

function response(
  h: H,
  turn: Turn,
  model: AnswerModel,
  working: boolean,
  showProgress: boolean,
): Child<Action>[] {
  switch (turn.state) {
    case "complete":
      return answer(h, model, turn);
    case "failed":
    case "submission-unknown":
      return [alert(h, turn.error)];
    case "agent-mode-unavailable":
    case "submission-rejected":
      return [
        alert(h, turn.error),
        ...(turn.state === "agent-mode-unavailable"
          ? [
              button(h, {
                label: "Retry in Chat",
                onClick: M.RetryInChat({ id: turn.id }),
                disabled: working,
                className: " mt-3 mr-2",
              }),
            ]
          : []),
        button(h, {
          label: "Edit question",
          onClick: M.EditQuestion({ question: turn.question }),
          disabled: working,
          className: " mt-3",
        }),
      ];
    case "paused":
      return [
        alert(h, turn.error),
        button(h, {
          label:
            turn.stage === "retrieving"
              ? "Retry result download"
              : "Resume answer",
          onClick: M.ResumeTurn({ id: turn.id }),
          disabled: working,
          className: " mt-3",
        }),
      ];
    case "cancelled":
      return [
        h.p.class("wb-muted text-sm py-2").children("Agent response stopped."),
      ];
    case "waiting":
    case "stopping":
    case "retrieving":
    case "submitting":
      return showProgress
        ? [h.p.class("wb-muted text-sm py-2").children(turnProgress(turn))]
        : [];
  }
}

function conversationTurn(
  h: H,
  turn: Turn,
  model: Model,
  working: boolean,
  activeId: string | undefined,
) {
  const showProgress = turn.id !== activeId;
  const reply = response(h, turn, model, working, showProgress);
  return h.div
    .key(turn.id)
    .class("genie-turn")
    .children(
      h.div
        .class("question-bubble")
        .children(
          h.p.children(turn.question),
          ...(turn.context && turn.filters
            ? [
                h.details
                  .class("genie-question-context")
                  .children(
                    h.summary
                      .attr(
                        "aria-label",
                        `${turn.context.title} · View context`,
                      )
                      .attr("title", "View question context")
                      .children(icon(h, "chevron-down")),
                    h.div
                      .class("mt-2")
                      .children(
                        turn.context.title,
                        filterSummary(h, turn.filters),
                      ),
                  ),
              ]
            : []),
        ),
      ...(reply.length
        ? [
            h.p
              .class("text-xs font-semibold mb-2 flex items-center gap-2")
              .children(icon(h, "sparkles"), "Genie"),
            ...reply,
          ]
        : []),
      ...(turn.id !== activeId && stoppableOperation(turn)
        ? [
            button(h, {
              label: "Stop pending answer",
              onClick: M.StopTurn({ id: turn.id }),
              disabled: model.clearingConversation,
              variant: "ghost",
              className: " mt-2",
            }),
          ]
        : []),
    );
}

export function history(
  h: H,
  model: Model,
  page: GenieContext["page"],
  enabled: boolean,
  working: boolean,
  activeId: string | undefined,
) {
  return h.div
    .class("genie-messages")
    .onMount(resultFocus({ open: !!model.panel?.result }))
    .children(
      ...(model.persistenceError ? [alert(h, model.persistenceError)] : []),
      ...(!model.turns.length && enabled ? [suggestions(h, page)] : []),
      h.div
        .attr("aria-live", "polite")
        .class("space-y-6")
        .children(
          model.turns.map((turn) =>
            conversationTurn(h, turn, model, working, activeId),
          ),
        ),
    );
}
