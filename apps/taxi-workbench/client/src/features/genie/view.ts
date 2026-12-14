import { Dialog } from "effect/ui/kit";
import { composerRef, returnToOpener } from "./focus";
import { Option } from "effect";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type {
  GenieContext,
  GenieMode,
} from "@effective-analytics/taxi-contracts/genie";
import { icon, selectField } from "@effective-analytics/ui-controls";
import { compactDateLabel, dateLabel } from "../../lib/format";
import { alert, button, type Child } from "../../ui/primitives";
import { history, turnProgress } from "./history-view";
import {
  activeTurn,
  type Model,
  sharesPageContext,
  stoppableOperation,
} from "./model";
import type { Html } from "effect/ui/html";
import { type Action, Message as M } from "./messages";
type H = Html.H<Action>;

type ViewInputs = {
  readonly mobile: boolean;
  readonly filters: Filters | null;
  readonly context: GenieContext;
};

function header(
  h: H,
  model: Model,
  {
    title,
    working,
  }: {
    readonly title: Child<Action>;
    readonly working: boolean;
  },
) {
  return h.div.class("genie-header").children(
    h.div.class("flex items-center gap-3").children(icon(h, "sparkles"), title),
    h.div.class("flex items-center gap-1").children(
      button(h, {
        label: icon(h, "plus"),
        onClick: M.NewConversation(),
        disabled: working || !model.turns.length,
        variant: "ghost",
        size: "icon",
      }).attr("aria-label", "New conversation"),
      button(h, {
        label: icon(h, model.panel?.expanded ? "minimize-2" : "maximize-2"),
        onClick: M.ExpandGenie(),
        className: " hidden md:inline-flex",
        variant: "ghost",
        size: "icon",
      }).attr(
        "aria-label",
        model.panel?.expanded ? "Minimize Genie" : "Expand Genie",
      ),
      button(h, {
        label: icon(h, "x"),
        onClick: M.CloseGenie(),
        variant: "ghost",
        size: "icon",
      }).attr("aria-label", "Close Genie"),
    ),
  );
}

function scope(
  h: H,
  model: Model,
  { context, filters }: Pick<ViewInputs, "context" | "filters">,
) {
  const summary = filters
    ? [
        context.title,
        compactDateLabel(filters),
        filters.zip && `ZIP ${filters.zip}`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return h.section
    .attr("aria-label", "Context for your next question")
    .class("genie-context")
    .children(
      filters
        ? h.details.children(
            h.summary
              .attr("title", summary)
              .children(
                icon(h, "table-2"),
                h.span.children(summary),
                icon(h, "chevron-down"),
              ),
            h.div
              .class("genie-context-details")
              .children(
                h.p.class("font-medium").children(context.title),
                h.p.children(
                  dateLabel(filters),
                  " · ",
                  filters.zip
                    ? `Pickup ZIP ${filters.zip}`
                    : "All pickup areas",
                ),
                h.p.children(
                  !sharesPageContext(context)
                    ? "The table’s rows, filters and sorting stay in Records."
                    : context.data
                      ? "Displayed data and applied filters included."
                      : "Applied filters included.",
                  " Earlier answers keep their original view.",
                ),
                h.p.children(
                  "Genie can make mistakes. Check the SQL and results.",
                ),
              ),
          )
        : alert(h, "Correct the page filters before asking Genie."),
      filters &&
        !sharesPageContext(context) &&
        h.p
          .class("genie-scope-note")
          .children("Genie uses only the pickup dates and ZIP."),
      Option.isSome(model.genieSelection) &&
        button(h, {
          label: icon(h, "x"),
          onClick: M.ClearSelection(),
          variant: "ghost",
          size: "icon",
        })
          .attr("aria-label", "Use whole page")
          .attr("title", "Use whole page"),
    );
}

function composer(
  h: H,
  model: Model,
  enabled: boolean,
  turn: ReturnType<typeof activeTurn>,
) {
  const draft = model.genieDraft;
  const stop = turn && stoppableOperation(turn) && M.StopTurn({ id: turn.id });
  const stopping = turn?.state === "stopping";
  const showStop = Boolean(stop) || stopping;
  const actionLabel = showStop ? "Stop Agent response" : "Send question";
  const progress = model.clearingConversation
    ? "Clearing conversation…"
    : turn && turnProgress(turn);
  return h.div.class("genie-composer").children(
    h.div
      .attr("role", "status")
      .children(
        progress &&
          h.p
            .class("genie-progress")
            .children(
              h.span.class("wb-spinner").attr("aria-hidden", "true"),
              progress,
            ),
      ),
    h.form
      .on("submit", M.SubmittedQuestion(), { preventDefault: true })
      .children(
        h.textarea
          .ref(composerRef)
          .attr("autofocus", "")
          .id("genie-composer")
          .attrs({
            "aria-label": "Ask a question about taxi data",
            placeholder: "Ask about taxi trips…",
            maxlength: "3500",
            rows: "1",
          })
          .disabled(!enabled)
          .value(draft)
          .on("input", ({ value }) => M.GenieDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing
                ? M.SubmittedQuestion()
                : undefined,
            { preventDefault: true },
          ),
        h.div.class("genie-compose-actions").children(
          selectField(
            h,
            "Genie mode",
            model.genieMode,
            { chat: "Chat", agent: "Agent" } satisfies Record<
              GenieMode,
              string
            >,
            (mode) => M.SetGenieMode({ mode }),
          ),
          button(
            h,
            showStop
              ? {
                  type: "button",
                  variant: "primary",
                  size: "icon",
                  disabled: model.clearingConversation,
                  busy: stopping,
                  ...(stop ? { onClick: stop } : {}),
                  label: h.span
                    .class("genie-stop-mark")
                    .attr("aria-hidden", "true"),
                }
              : {
                  type: "submit",
                  variant: "primary",
                  size: "icon",
                  disabled:
                    !enabled ||
                    !!turn ||
                    model.clearingConversation ||
                    !draft.trim(),
                  label: icon(h, "arrow-up"),
                },
          )
            .attr("aria-label", actionLabel)
            .attr("title", showStop ? actionLabel : undefined),
        ),
      ),
  );
}

export function genieHelperView(
  h: H,
  model: Model,
  { mobile, filters, context: pageContext }: ViewInputs,
) {
  const context = Option.getOrElse(model.genieSelection, () => pageContext);
  const enabled = filters !== null;
  const active = activeTurn(model);
  const working = model.clearingConversation || active !== undefined;
  return Dialog(h, {
    key: "genie-helper",
    props: {
      id: "genie-helper",
      open: true,
      modal: mobile,
      finalFocus: false,
      topLayer: mobile,
      disablePointerDismissal: !mobile,
    },
    onEmit: {
      RequestedClose: ({ reason }) =>
        reason === "escape-key" &&
        !mobile &&
        !document.activeElement?.closest("#genie-helper")
          ? undefined
          : M.DismissGenie(),
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    view: (parts) => {
      const panel = parts.popup(
        h.div.class(
          model.panel?.expanded ? "genie-panel expanded" : "genie-panel",
        ),
      );
      const viewport = parts.viewport(
        h.div.key("viewport").class(mobile ? "wb-modal-viewport" : "contents"),
      );
      const portal = parts.portal(
        h.div.class(mobile ? "wb-modal-host" : "contents"),
      );
      const content = panel.children(
        header(h, model, {
          title: parts.title(h.h2).children("Genie"),
          working,
        }),
        history(h, model, context.page, enabled, working, active?.id),
        scope(h, model, { context, filters }),
        composer(h, model, enabled, active),
      );
      return h.div
        .class("contents")
        .onMount(returnToOpener())
        .children(
          portal?.children(
            mobile && parts.backdrop(h.div.class("wb-modal-backdrop")),
            viewport.children(content),
          ),
        );
    },
  });
}
