import { HttpApiClient } from "effect/http-api";
import type { Html } from "effect/ui/html";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import type { GenieReply } from "@effective-analytics/taxi-contracts/genie";
import { localTable } from "@effective-analytics/table";
import { icon } from "@effective-analytics/ui-controls";
import { alert, button } from "../../ui/primitives";

import { Message, type Action } from "./messages";
import type { Model, ResultId } from "./model";

type H = Html.H<Action>;
type Result = GenieReply["queries"][number];
const csvUrl = HttpApiClient.urlBuilder(AppApi).genie.downloadCsv;

function download(h: H, reply: GenieReply, attachmentId: string) {
  return h.form
    .attr("method", "post")
    .attr(
      "action",
      csvUrl({
        params: {
          conversationId: reply.conversationId,
          messageId: reply.messageId,
          attachmentId,
        },
      }),
    )
    .attr("target", "_blank")
    .attr("rel", "noopener")
    .children(
      reply.grant &&
        h.input.attr("type", "hidden").attr("name", "grant").value(reply.grant),
      button(h, { label: "Download full CSV", type: "submit", size: "small" }),
      h.p
        .class("wb-muted mt-1 text-xs")
        .children(
          "Reruns the original query with the latest data. Table filters and sorting apply only to the returned rows.",
        ),
    );
}

type AnswerResult = {
  readonly id: typeof ResultId.Type;
  readonly reply: GenieReply;
  readonly result: Result;
};

function details(
  h: H,
  clipboard: Model["clipboard"],
  { id, reply, result }: AnswerResult,
) {
  const status = clipboard?.id === id ? clipboard.status : undefined;
  return h.details.class("genie-result-details").children(
    h.summary
      .attrs({
        "aria-label": "Result details",
        title: "Result details and SQL",
      })
      .children(icon(h, "ellipsis")),
    h.div.class("genie-result-meta").children(
      h.p.children(result.description),
      h.p
        .class("wb-muted text-xs")
        .children(
          result.truncated
            ? "Genie returned only part of the result. Filters and sorting apply only to these rows."
            : "Filters and sorting apply only to this answer.",
        ),
      reply.mode !== "agent" &&
        result.attachmentId &&
        download(h, reply, result.attachmentId),
      h.h4.children("Generated SQL"),
      h.pre
        .class("whitespace-pre-wrap break-all text-xs leading-5 wb-muted")
        .children(result.sql),
      button(h, {
        label: status === "copied" ? "Copied" : "Copy SQL",
        onClick: Message.CopySql({ id, sql: result.sql }),
        size: "small",
      }),
      status === "failed" &&
        alert(h, "Unable to copy. Select the SQL above to copy it."),
    ),
  );
}

export function answerResult(
  h: H,
  model: Pick<Model, "clipboard" | "panel">,
  answer: AnswerResult,
) {
  const { id, result } = answer;
  const open = model.panel?.result?.id === id;
  const caption = result.description || "Genie query result";
  const label = open ? "Back to conversation" : "Open result in workspace";
  return h.section
    .key(id)
    .class(open ? "query-result genie-result-open" : "query-result")
    .children(
      h.div.class("genie-result-heading").children(
        button(h, {
          label: open
            ? h.span
                .class("inline-flex items-center gap-1")
                .children(icon(h, "chevron-left"), label)
            : icon(h, "arrow-up-right"),
          variant: "ghost",
          size: "small",
          onClick: Message.ShowResult({ id: open ? null : id }),
        }).attrs({ "aria-label": label, title: label }),
        open && h.h3.children(caption),
      ),
      details(h, model.clipboard, answer),
      localTable(h, {
        key: id,
        caption,
        columns: result.columns,
        rows: result.rows,
        compact: !open,
        truncated: result.truncated,
      }),
    );
}
