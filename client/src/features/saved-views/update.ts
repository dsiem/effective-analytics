import type { SavedViewServices } from "./workflow";
import { menuId, searchId } from "./picker";
import { Command, type Component } from "effect/ui";
import { type Filters, sameFilters } from "@dsiem/taxi-contracts/filters";
import { Option } from "effect";
import { UiStruct } from "effect/ui";

import type { Transition } from "@dsiem/workbench-ui/transition";
import type * as Browser from "./browser-model";
import {
  clearBrowser,
  refreshBrowser,
  selectBrowser,
  updateBrowser,
} from "./browser-update";
import * as SavedViewsCommands from "./commands";
import {
  type BrowserMessage,
  savedViewWrite,
  Message as M,
  type Message,
} from "./messages";
import type { Model } from "./model";
import { writes } from "./workflow";

function withBrowser(
  model: Model,
  changed: Transition<
    Browser.Model,
    Message | Component.Noop,
    SavedViewServices
  >,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  return {
    model:
      changed.model === model.browser
        ? model
        : UiStruct.evolve(model, { browser: () => changed.model }),
    commands: changed.commands ?? [],
  };
}

export function leaveExplore(model: Model): Model {
  return {
    ...model,
    browser: clearBrowser(model.browser).model,
    notice: "",
  };
}

function updateWrites(
  model: Model,
  message: typeof writes.Message.Type,
  context: Context,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  const changed = writes.update(model.writes, message);
  const next =
    changed.model === model.writes
      ? model
      : { ...model, writes: changed.model };
  const commands = (changed.commands ?? []).map((command) =>
    Command.map(command, savedViewWrite),
  );
  const result = changed.outMessage;
  if (!result) return { model: next, commands };

  const removedId = result._tag === "Deleted" ? result.id : null;
  const saved = result._tag === "Saved" ? result.row : null;
  const refreshed = withBrowser(
    {
      ...next,
      selection:
        saved &&
        (!context.filters || sameFilters(saved.filters, context.filters))
          ? Option.some({
              id: saved.id,
              title: saved.title,
              filters: saved.filters,
            })
          : Option.filter(next.selection, ({ id }) => id !== removedId),
      notice: saved ? `Saved “${saved.title}”` : removedId ? "" : next.notice,
    },
    refreshBrowser(next.browser, removedId),
  );
  const focusSearch =
    result._tag === "Deleted" ||
    result._tag === "Pinned" ||
    (result._tag === "WriteFailed" && result.action === "Pin");
  return {
    ...refreshed,
    commands: [
      ...commands,
      ...(refreshed.commands ?? []),
      ...(focusSearch && next.browser.pickerOpen
        ? [SavedViewsCommands.FocusSavedView.make({ id: searchId })]
        : []),
    ],
  };
}

export function updateSavedViews(
  model: Model,
  message: Message,
  context: Context,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  const browser = (message: BrowserMessage) =>
    withBrowser(model, updateBrowser(model.browser, message));

  return M.match(message, {
    CloseSavedViewDialog: () => {
      const panel = model.writes.panel;
      const closed = updateWrites(model, writes.Message.Cancel(), context);
      if (
        closed.model.writes.panel._tag !== "Browse" ||
        !model.browser.pickerOpen
      )
        return closed;
      const rowId =
        panel._tag === "Delete"
          ? panel.row.id
          : panel._tag === "Editor" && panel.editor.draft.version !== null
            ? panel.editor.draft.id
            : null;
      if (rowId === null) return closed;
      return {
        ...closed,
        commands: [
          ...(closed.commands ?? []),
          SavedViewsCommands.FocusSavedView.make({ id: menuId(rowId) }),
        ],
      };
    },
    NewSavedView: () =>
      context.filters
        ? updateWrites(
            model,
            writes.Message.New({ input: context.filters }),
            context,
          )
        : { model },
    GotFindingWriteMessage: ({ message }) =>
      updateWrites(model, message, context),
    RestoreView: ({ savedView: { id, title, filters } }) =>
      withBrowser(
        UiStruct.evolve(model, {
          selection: () => Option.some({ id, title, filters }),
          notice: () => "",
        }),
        selectBrowser(model.browser, id),
      ),
    ClearView: () =>
      withBrowser(
        UiStruct.evolve(model, { selection: Option.none, notice: () => "" }),
        clearBrowser(model.browser),
      ),
    SetPickerOpen: browser,
    MovedSavedViewPickerFocus: browser,
    SavedViewSearchChanged: browser,
    BrowseSavedViews: browser,
    ShowSavedViewShortcuts: browser,
    LoadSavedViewShortcuts: browser,
    LoadedSavedViewShortcuts: browser,
    CompletedPersistRecentSavedViews: browser,
    CompletedRememberRecentSavedView: browser,
    CompletedFocusSavedViewSearch: browser,
  });
}

export type Context = { readonly filters: Filters | null };
