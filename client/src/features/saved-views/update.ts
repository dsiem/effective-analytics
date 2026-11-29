import type { SavedViewServices } from "./workflow";
import { searchId } from "./picker";
import { Command, type Component } from "@effect/ui";
import { type Filters, sameFilters } from "@dsiem/taxi-contracts/filters";
import { Option } from "effect";
import { UiStruct } from "@effect/ui";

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
  findingWrite,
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

export function closeSavedViewsPicker(
  model: Model,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  return model.browser.pickerOpen
    ? withBrowser(model, clearBrowser(model.browser))
    : { model };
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
    Command.map(command, findingWrite),
  );
  const result = changed.outMessage;
  if (!result) return { model: next, commands };

  const removedId = result._tag === "Deleted" ? result.id : null;
  const saved = result._tag === "Saved" ? result.row : null;
  const refreshed = withBrowser(
    {
      ...next,
      selection:
        saved && sameFilters(saved.filters, context.filters)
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
): Transition<Model, Message | Component.Noop, SavedViewServices, Out> {
  const browser = (message: BrowserMessage) =>
    withBrowser(model, updateBrowser(model.browser, message));

  return M.match(message, {
    CloseSavedViewDialog: () => {
      const panel = model.writes.panel;
      if (
        (panel._tag === "Editor" && panel.editor.saving) ||
        (panel._tag === "Delete" && panel.busy)
      )
        return { model };
      return updateWrites(model, writes.Message.Cancel(), context);
    },
    NewSavedView: () =>
      updateWrites(
        model,
        writes.Message.New({ input: context.filters }),
        context,
      ),
    GotFindingWriteMessage: ({ message }) =>
      updateWrites(model, message, context),
    RestoreView: ({ savedView: { id, title, filters } }) => {
      const changed = withBrowser(
        UiStruct.evolve(model, {
          selection: () => Option.some({ id, title, filters }),
          notice: () => "",
        }),
        selectBrowser(model.browser, id),
      );
      return {
        ...changed,
        outMessage: { _tag: "RestoreFilters" as const, filters },
      };
    },
    ClearView: () => ({
      ...withBrowser(
        UiStruct.evolve(model, { selection: Option.none, notice: () => "" }),
        clearBrowser(model.browser),
      ),
      outMessage: { _tag: "RestoreFilters" as const, filters: {} },
    }),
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

export type Context = { readonly filters: Filters };

export const clearNotice = (model: Model): Model =>
  model.notice ? UiStruct.evolve(model, { notice: () => "" }) : model;

export type Out = {
  readonly _tag: "RestoreFilters";
  readonly filters: Filters;
};
