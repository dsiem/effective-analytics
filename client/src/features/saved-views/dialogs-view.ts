import * as SavedViews from "@dsiem/workbench-ui/saved-views";
import { filterSummary } from "../../domain/filter-summary";
import { dialog } from "../../ui/dialog";
import { icon } from "../../ui/icons";
import { alert, button } from "../../ui/primitives";
import type { Model } from "./model";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;
import { Message as M } from "./messages";
import { savedViewWrite } from "./messages";
import { writes } from "./workflow";

const close = (h: H, label = "Close") =>
  button(h, {
    label: icon(h, "x"),
    onClick: savedViewWrite(writes.Message.Cancel()),
    className: " wb-dialog-close",
    variant: "ghost",
  }).attr("aria-label", label);
function editor(h: H, model: Model) {
  const panel = model.writes.panel;
  if (panel._tag !== "Editor") return null;
  const { editor } = panel;
  const { draft, saving } = editor;
  const name =
    draft.version === null
      ? "What would you call this view?"
      : "Edit saved view";
  return dialog(h, {
    id: "saved-view-dialog",
    onClose: M.CloseSavedViewDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      close(h),
      h.div
        .class("wb-dialog-header")
        .children(
          title.children(name),
          ...(draft.version !== null
            ? [
                h.p
                  .class("wb-muted text-sm mt-2")
                  .children("Update the name or finding for your team."),
              ]
            : []),
        ),
      h.form
        .on("submit", savedViewWrite(writes.Message.Save()))
        .class("p-6 space-y-5")
        .children(
          ...SavedViews.fields(h, {
            id: "saved-view",
            autoFocusTitle: true,
            title: draft.title,
            body: draft.body,
            readOnly: saving,
            titleLabel: "View name",
            bodyLabel: "Finding (optional)",
            titlePlaceholder: "e.g. Midtown fare review",
            bodyPlaceholder:
              "What is worth returning to? Add context or a next step…",
            onChange: (field, value) =>
              savedViewWrite(writes.Message.Change({ field, value })),
          }),
          h.div
            .class("wb-inset-panel")
            .children(
              h.p.class("text-sm font-medium mb-2").children("Applied filters"),
              filterSummary(h, draft.filters),
              h.p
                .class("wb-muted text-xs leading-5 mt-3")
                .children(
                  draft.version !== null
                    ? "This saved view keeps its original filters, even when your Explore view changes."
                    : "Saved views store global pickup dates and ZIP. Reopening a view resets trip sorting to latest pickup.",
                ),
            ),
          ...(editor.error ? [alert(h, editor.error)] : []),
          h.div.class("flex justify-end gap-2").children(
            button(h, {
              label: "Cancel",
              onClick: savedViewWrite(writes.Message.Cancel()),
              disabled: saving,
            }),
            button(h, {
              type: "submit",
              label: saving ? "Saving…" : "Save view",
              disabled: saving || !draft.title.trim(),
              variant: "primary",
            }),
          ),
        ),
    ],
  });
}
function deleteDialog(h: H, model: Model) {
  const panel = model.writes.panel;
  if (panel._tag !== "Delete") return null;
  return dialog(h, {
    id: "delete-saved-view",
    onClose: M.CloseSavedViewDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      h.div
        .class("wb-dialog-header")
        .children(
          title.children("Delete this saved view?"),
          h.p
            .class("wb-muted text-sm mt-2")
            .children(`“${panel.row.title}” will be removed from saved views.`),
        ),
      ...(panel.error ? [alert(h, panel.error)] : []),
      h.div.class("wb-dialog-footer").children(
        button(h, {
          label: "Cancel",
          onClick: savedViewWrite(writes.Message.Cancel()),
          disabled: panel.busy,
        }).attr("autofocus", ""),
        button(h, {
          label: panel.busy ? "Deleting…" : "Delete view",
          onClick: savedViewWrite(writes.Message.Confirm()),
          disabled: panel.busy,
          variant: "destructive",
        }),
      ),
    ],
  });
}

export const editorView = (h: H, model: Model) => editor(h, model);

export const deleteDialogView = (h: H, model: Model) => deleteDialog(h, model);
