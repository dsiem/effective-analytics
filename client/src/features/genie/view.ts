import { composerRef } from "./focus";
import { Option } from "effect";
import type { Filters } from "@dsiem/taxi-contracts/filters";
import { GenieMode, type GenieContext } from "@dsiem/taxi-contracts/genie";
import { filterSummary } from "../../domain/filter-summary";
import { dialog } from "../../ui/dialog";
import { icon } from "../../ui/icons";
import { alert, button, type Child } from "../../ui/primitives";
import { PanelReturnFocus } from "./focus";
import { history, turnProgress } from "./history-view";
import { activeTurn, type Model, stoppableOperation } from "./model";
import type { Html } from "effect/ui/html";
import type { Action } from "./messages";
type H = Html.H<Action>;
import { Message as M } from "./messages";

type ViewInputs = {
  readonly mobile: boolean;
  readonly filters: Filters | null;
  readonly context: GenieContext;
};

function header(
  h: H,
  model: Model,
  {
    floating,
    title,
    working,
  }: {
    readonly floating: boolean;
    readonly title: Child<Action>;
    readonly working: boolean;
  },
) {
  return h.div.class("genie-header").children(
    h.div
      .class("flex items-center gap-3")
      .children(
        h.span.class("icon-tile").children(icon(h, "sparkles")),
        floating
          ? title
          : h.div.children(
              title,
              h.p.class("muted text-xs").children("Your data, in context"),
            ),
      ),
    h.div.class("flex items-center gap-1").children(
      button(h, {
        label: icon(h, "plus"),
        onClick: M.NewConversation(),
        disabled: working || !model.turns.length,
        variant: "ghost",
      }).attr("aria-label", "New conversation"),
      ...(floating
        ? [
            button(h, {
              label: icon(h, model.genieExpanded ? "minimize-2" : "maximize-2"),
              onClick: M.ExpandGenie(),
              className: " hidden md:inline-flex",
              variant: "ghost",
            }).attr(
              "aria-label",
              model.genieExpanded ? "Minimize Genie" : "Expand Genie",
            ),
            button(h, {
              label: icon(h, "x"),
              onClick: M.CloseGenie(),
              variant: "ghost",
            }).attr("aria-label", "Close Genie"),
          ]
        : []),
    ),
  );
}

function scope(
  h: H,
  model: Model,
  { context, filters }: Pick<ViewInputs, "context" | "filters">,
) {
  return h.section
    .attr("aria-label", "Explore view for your next question")
    .class("genie-context")
    .children(
      h.div.class("flex items-center justify-between gap-2 mb-2").children(
        h.div.children(
          h.p.class("muted text-xs font-medium mb-1").children("Looking at"),
          h.h3.class("text-sm font-medium").children(context.title),
        ),
        ...(Option.isSome(model.genieSelection)
          ? [
              button(h, {
                label: icon(h, "x"),
                onClick: M.ClearSelection(),
                variant: "ghost",
              }).attr("aria-label", "Use whole page"),
            ]
          : []),
      ),
      ...(filters
        ? [filterSummary(h, filters)]
        : [alert(h, "Correct the page filters before asking Genie.")]),
      h.p
        .class("muted text-[11px] leading-4 mt-2")
        .children(
          `${context.data ? "Displayed data and applied filters included." : "Applied filters included."} Earlier answers keep their original view.`,
        ),
    );
}

function composer(
  h: H,
  model: Model,
  enabled: boolean,
  turn: ReturnType<typeof activeTurn>,
  modal: boolean,
  floating: boolean,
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
              h.span.class("spinner").attr("aria-hidden", "true"),
              progress,
            ),
      ),
    h.form
      .on("submit", M.SubmittedQuestion(), { preventDefault: true })
      .children(
        h.textarea
          .ref(composerRef)
          .attr("autofocus", modal ? "" : undefined)
          .id("genie-composer")
          .attrs({
            "aria-label": "Ask a question about taxi data",
            placeholder: "Ask about this view…",
            maxlength: "3500",
          })
          .disabled(!enabled)
          .value(draft)
          .on("input", ({ value }) => M.GenieDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing
                ? M.SubmittedQuestion()
                : key === "Escape" && floating
                  ? M.CloseGenie()
                  : undefined,
            { preventDefault: true },
          ),
        h.div.class("flex items-center justify-between gap-2 mt-2").children(
          h.div
            .class("tabs genie-mode")
            .attr("role", "radiogroup")
            .attr("aria-label", "Genie mode")
            .children(
              GenieMode.literals.map((mode) =>
                h.label.children(
                  h.input
                    .attr("type", "radio")
                    .attr("name", "genie-mode")
                    .value(mode)
                    .checked(model.genieMode === mode)
                    .on("change", M.SetGenieMode({ mode })),
                  h.span
                    .class("tab")
                    .children(mode === "chat" ? "Chat" : "Agent"),
                ),
              ),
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
    h.p
      .class("muted text-[11px] text-center mt-2")
      .children("Genie can make mistakes. Check the SQL and results."),
  );
}

function assistantView(
  h: H,
  model: Model,
  { mobile, filters, context: pageContext }: ViewInputs,
  floating = false,
) {
  const context = Option.getOrElse(model.genieSelection, () => pageContext);
  const enabled = filters !== null;
  const active = activeTurn(model);
  const working = model.clearingConversation || active !== undefined;
  const modal = floating && mobile;
  const content = (heading = h.h2.id("genie-title")): Child<Action>[] => [
    header(h, model, { floating, title: heading.children("Genie"), working }),
    scope(h, model, { context, filters }),
    history(h, model, context.page, enabled, working, active?.id),
    composer(h, model, enabled, active, modal, floating),
  ];
  if (!floating) return h.div.class("genie-full").children(content());
  const classes = `genie-panel ${model.genieExpanded ? "expanded" : ""}`;
  if (modal)
    return dialog(h, {
      id: "genie-helper",
      onClose: M.CloseGenie(),
      className: classes,
      children: content,
    });
  // The desktop helper stays non-modal so the user can explore alongside it.
  return h.dialog
    .key("genie-helper")
    .onMount(PanelReturnFocus())
    .attr("open", "")
    .attr("aria-labelledby", "genie-title")
    .class(classes)
    .on(
      "keydown",
      ({ key }) => (key === "Escape" ? M.CloseGenie() : undefined),
      { preventDefault: true },
    )
    .children(content());
}

export const genieView = (h: H, model: Model, inputs: ViewInputs) =>
  assistantView(h, model, inputs);
export const genieHelperView = (h: H, model: Model, inputs: ViewInputs) =>
  assistantView(h, model, inputs, true);
