import { card, skeleton, type H } from "@effective-analytics/workbench-ui";
import { button } from "@effective-analytics/workbench-ui/workspace-frame";
import type { Notice } from "../lib/request-state";
import { icon } from "@effective-analytics/ui-controls";
export {
  button,
  type ButtonOptions,
} from "@effective-analytics/workbench-ui/workspace-frame";
export {
  card,
  metric,
  panelHeader,
  title,
  type H,
} from "@effective-analytics/workbench-ui";

export const badge = <Message>(h: H<Message>, text: string) =>
  h.span.class("wb-badge").children(text);
export const loading = <Message>(h: H<Message>, text = "Loading…") =>
  h.div
    .attr("aria-busy", "true")
    .attr("aria-label", text)
    .class("space-y-4 p-4")
    .children(skeleton(h, "75%"), skeleton(h), skeleton(h, "58%"));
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
  import("@effective-analytics/workbench-ui").Child<M>;
