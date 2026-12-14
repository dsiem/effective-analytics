import * as SavedFilters from "@effective-analytics/workbench-ui/saved-filters";
import { filterSummary } from "../../domain/filter-summary";
import { dialog, dialogHeader } from "../../ui/dialog";
import { alert, button } from "../../ui/primitives";
import type { Model } from "./model";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;
import { Message as M, savedFilterWrite } from "./messages";
import { rowDialogId } from "./picker";
import { writes } from "./workflow";

export function editorView(h: H, model: Model, saveHint: string) {
  const panel = model.writes.panel;
  if (panel._tag !== "Editor") return null;
  const { editor } = panel;
  const { draft, saving } = editor;
  const name =
    draft.version !== null
      ? "Edit saved filters"
      : editor.sourceId
        ? "Save a copy"
        : "Name these filters";
  return dialog(h, {
    id: editor.sourceId ? rowDialogId(editor.sourceId) : "saved-filter-dialog",
    onClose: M.CloseSavedFilterDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      dialogHeader(h, {
        title: title.children(name),
        onClose: M.CloseSavedFilterDialog(),
        disabled: saving,
      }),
      h.form.on("submit", savedFilterWrite(writes.Message.Save())).children(
        h.div.class("wb-dialog-body space-y-5").children(
          ...SavedFilters.fields(h, {
            id: "saved-filter",
            autoFocusTitle: true,
            title: draft.title,
            body: draft.body,
            readOnly: saving,
            visibility: draft.visibility,
            onVisibility: (visibility) =>
              savedFilterWrite(writes.Message.SetVisibility({ visibility })),
            titlePlaceholder: "e.g. Midtown fare review",
            bodyPlaceholder:
              "What is worth returning to? Add context or a next step…",
            onChange: (field, value) =>
              savedFilterWrite(writes.Message.Change({ field, value })),
          }),
          h.div
            .class("wb-inset-panel")
            .children(
              h.p
                .class("text-sm font-medium mb-2")
                .children(
                  editor.sourceId ? "Original filters" : "Applied filters",
                ),
              filterSummary(h, draft.filters),
              h.p
                .class("wb-muted text-xs leading-5 mt-3")
                .children(
                  draft.version !== null
                    ? "Editing the name, finding, or access keeps the original pickup dates and ZIP."
                    : editor.sourceId
                      ? "The copy keeps the original pickup dates and ZIP."
                      : saveHint,
                ),
            ),
          ...(editor.error ? [alert(h, editor.error)] : []),
        ),
        h.div.class("wb-dialog-footer").children(
          button(h, {
            label: "Cancel",
            onClick: M.CloseSavedFilterDialog(),
            disabled: saving,
          }),
          button(h, {
            type: "submit",
            label: saving ? "Saving…" : "Save filters",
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
    onClose: M.CloseSavedFilterDialog(),
    className: "wb-dialog-panel overflow-y-auto",
    children: (title) => [
      dialogHeader(h, {
        title: title.children("Delete these saved filters?"),
        description: `“${panel.row.title}” will be removed from saved filters.`,
        onClose: M.CloseSavedFilterDialog(),
        disabled: panel.busy,
      }),
      ...(panel.error
        ? [h.div.class("wb-dialog-body").children(alert(h, panel.error))]
        : []),
      h.div.class("wb-dialog-footer").children(
        button(h, {
          label: "Cancel",
          onClick: M.CloseSavedFilterDialog(),
          disabled: panel.busy,
        }).attr("autofocus", ""),
        button(h, {
          label: panel.busy ? "Deleting…" : "Delete filters",
          onClick: savedFilterWrite(writes.Message.Confirm()),
          disabled: panel.busy,
          variant: "destructive",
        }),
      ),
    ],
  });
}

export const deleteDialogView = (h: H, model: Model) => deleteDialog(h, model);
