import { card, type H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Notice } from "../lib/request-state";
import { icon } from "./icons";
export {
  button,
  type ButtonOptions,
} from "@dsiem/workbench-ui/workspace-frame";
export {
  card,
  metric,
  panelHeader,
  table,
  title,
  type H,
} from "@dsiem/workbench-ui";

export const badge = <Message>(h: H<Message>, text: string) =>
  h.span.class("wb-badge").children(text);
export const loading = <Message>(h: H<Message>, text = "Loading…") =>
  card(h, [h.p.attr("role", "status").children(text)], "wb-loading");
export const error = <Message>(h: H<Message>, text: Notice, retry?: Message) =>
  card(
    h,
    [
      ...(typeof text === "string"
        ? [
            h.h2.children("Request failed"),
            h.p.attr("role", "alert").class("wb-muted mt-2").children(text),
          ]
        : [alert(h, text)]),
      ...(retry
        ? [
            button(h, {
              label: "Try again",
              onClick: retry,
              className: " mt-5",
            }),
          ]
        : []),
    ],
    "p-8",
  );
export const alert = <Message>(h: H<Message>, notice: Notice, detail = "") =>
  typeof notice === "string"
    ? h.p
        .attr("role", "alert")
        .class("text-sm wb-error-text")
        .children(notice + detail)
    : h.p
        .attr("role", "alert")
        .class("wb-permission-notice")
        .children(icon(h, "lock"), h.span.children(notice.message + detail));

export type Child<M = import("../app/message").Message> =
  import("@dsiem/workbench-ui").Child<M>;
