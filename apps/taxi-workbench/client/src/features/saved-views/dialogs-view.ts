import * as SavedViews from "@effective-analytics/workbench-ui/saved-views";
import { filterSummary } from "../../domain/filter-summary";
import { dialog, dialogHeader } from "../../ui/dialog";
import { alert, button } from "../../ui/primitives";
import type { Model } from "./model";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;
import { Message as M } from "./messages";
import { savedViewWrite } from "./messages";
import { rowDialogId } from "./picker";
import { writes } from "./workflow";

function editor(h: H, model: Model) {
  const panel = model.writes.panel;
  if (panel._tag !== "Editor") return null;
  const { editor } = panel;
  const { draft, saving } = editor;
  const name =
    draft.version !== null
      ? "Edit saved view"
      : editor.sourceId
        ? "Save a copy"
        : "What would you call this view?";
  return dialog(h, {
    id: editor.sourceId ? rowDialogId(editor.sourceId) : "saved-view-dialog",
    onClose: M.CloseSavedViewDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      dialogHeader(h, {
        title: title.children(name),
        onClose: M.CloseSavedViewDialog(),
        disabled: saving,
      }),
      h.form.on("submit", savedViewWrite(writes.Message.Save())).children(
        h.div.class("wb-dialog-body space-y-5").children(
          ...SavedViews.fields(h, {
            id: "saved-view",
            autoFocusTitle: true,
            title: draft.title,
            body: draft.body,
            readOnly: saving,
            visibility: draft.visibility,
            onVisibility: (visibility) =>
              savedViewWrite(writes.Message.SetVisibility({ visibility })),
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
        ),
        h.div.class("wb-dialog-footer").children(
          button(h, {
            label: "Cancel",
            onClick: M.CloseSavedViewDialog(),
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
    id: rowDialogId(panel.row.id),
    onClose: M.CloseSavedViewDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      dialogHeader(h, {
        title: title.children("Delete this saved view?"),
        description: `“${panel.row.title}” will be removed from saved views.`,
        onClose: M.CloseSavedViewDialog(),
        disabled: panel.busy,
      }),
      ...(panel.error
        ? [h.div.class("wb-dialog-body").children(alert(h, panel.error))]
        : []),
      h.div.class("wb-dialog-footer").children(
        button(h, {
          label: "Cancel",
          onClick: M.CloseSavedViewDialog(),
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
