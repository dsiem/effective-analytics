import { queryFailure } from "@effective-analytics/workbench-ui/query-progress";
import { button, card, error, type H } from "./primitives";
import type { Notice } from "../lib/request-state";

export const reportFailure = <M>(
  h: H<M>,
  label: string,
  notice: Notice,
  retry: M,
) =>
  h.div
    .class("contents")
    .children(
      error(h, notice, retry),
      queryFailure(
        h,
        label,
        typeof notice === "string" ? notice : notice.message,
        retry,
      ),
    );

export const cancelledReport = <M>(h: H<M>, retry: M) =>
  card(
    h,
    [
      h.p.attr("role", "status").children("Loading cancelled."),
      button(h, { label: "Try again", onClick: retry, className: "mt-3" }),
    ],
    "p-8 text-center",
  );
