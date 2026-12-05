import { HttpApiClient } from "effect/http-api";
import { Lexer } from "marked";
import { AppApi } from "@dsiem/taxi-contracts/api";
import type { GenieContext, GenieReply } from "@dsiem/taxi-contracts/genie";
import { filterSummary } from "../../domain/filter-summary";
import { icon } from "../../ui/icons";
import { localTable } from "@dsiem/workbench-ui";
import { alert, button, type Child } from "../../ui/primitives";
import { markdown } from "./markdown-view";
import { type Model, stoppableOperation, type Turn } from "./model";
import type { Html } from "effect/ui/html";
import type { Action } from "./messages";
type H = Html.H<Action>;
import { Message as M } from "./messages";

const csvUrl = HttpApiClient.urlBuilder(AppApi).genie.downloadCsv;

const questions = {
  overview: [
    "Explain the main patterns in this view.",
    "Compare weekday and weekend trip activity.",
    "Which pickup hours have the highest average fare?",
  ],
  trips: [
    "Summarize the visible trips and point out unusual fares or distances.",
    "Find unusually high fares in the filtered dataset.",
    "Compare average fare by trip distance.",
  ],
  map: [
    "Explain the spatial pattern in this view.",
    "Compare the busiest areas shown here.",
    "Which areas have the highest average fare?",
  ],
  "saved-views": [
    "Summarize trip activity for the current filters.",
    "Compare weekday and weekend fares.",
  ],
  genie: [
    "Which pickup ZIP codes have the most trips?",
    "How does the average fare change by hour of day?",
    "Show total trips and fare revenue by month.",
  ],
};
function answer(h: H, clipboard: string, reply: GenieReply): Child<Action>[] {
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
      h.div.class("query-result").children(
        h.p
          .class(
            "text-xs font-medium px-3 py-2 border-b bg-(--wb-surface-soft)",
          )
          .children(result.description),
        localTable(h, {
          key: JSON.stringify([reply.conversationId, reply.messageId, index]),
          caption: result.description || "Genie query result",
          columns: result.columns,
          rows: result.rows,
        }),
        ...(result.truncated
          ? [
              h.p
                .class("border-t px-3 py-2 text-xs wb-muted")
                .children("Showing a bounded preview of the query result."),
            ]
          : []),
        ...(reply.mode !== "agent" && result.attachmentId
          ? [
              h.form
                .class("border-t p-3")
                .attr("method", "post")
                .attr(
                  "action",
                  csvUrl({
                    params: {
                      conversationId: reply.conversationId,
                      messageId: reply.messageId,
                      attachmentId: result.attachmentId,
                    },
                  }),
                )
                .attr("target", "_blank")
                .attr("rel", "noopener")
                .children(
                  ...(reply.grant
                    ? [
                        h.input
                          .attr("type", "hidden")
                          .attr("name", "grant")
                          .value(reply.grant),
                      ]
                    : []),
                  button(h, {
                    label: "Download full CSV",
                    type: "submit",
                    size: "small",
                  }),
                  h.p
                    .class("wb-muted mt-1 text-xs")
                    .children(
                      "Reruns the original query with the latest data. Table filters and sorting apply only to the returned rows.",
                    ),
                ),
            ]
          : []),
        h.details.class("border-t p-3").children(
          h.summary
            .class("text-xs font-medium cursor-pointer")
            .children("View generated SQL"),
          h.pre
            .class(
              "mt-3 whitespace-pre-wrap break-all text-xs leading-5 wb-muted",
            )
            .children(result.sql),
          button(h, {
            label: clipboard === "Copied" ? "Copied" : "Copy SQL",
            onClick: M.CopySql({ sql: result.sql }),
            className: " mt-2",
            variant: "ghost",
          }),
          ...(clipboard && clipboard !== "Copied" ? [alert(h, clipboard)] : []),
        ),
      ),
    ),
  ];
}

function suggestions(h: H, page: GenieContext["page"]) {
  return h.div.class("genie-welcome").children(
    h.h3.class("text-lg font-semibold").children("What caught your eye?"),
    h.p
      .class("wb-muted text-sm leading-6 mt-2 mb-5")
      .children(
        "Explain what you’re seeing or ask Genie to run another analysis.",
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
  clipboard: string,
  working: boolean,
  showProgress: boolean,
): Child<Action>[] {
  switch (turn.state) {
    case "complete":
      return answer(h, clipboard, turn.reply);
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
  model: Pick<Model, "clipboard" | "clearingConversation">,
  working: boolean,
  activeId: string | undefined,
) {
  const showProgress = turn.id !== activeId;
  const reply = response(h, turn, model.clipboard, working, showProgress);
  return h.div.key(turn.id).children(
    h.div
      .class("question-bubble")
      .children(
        h.p.children(turn.question),
        ...(turn.context && turn.filters
          ? [
              h.details
                .class("text-xs wb-muted mt-2")
                .children(
                  h.summary
                    .class("cursor-pointer")
                    .children(`${turn.context.title} · View context`),
                  h.div.class("mt-2").children(filterSummary(h, turn.filters)),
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
  return h.div.class("genie-messages").children(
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
