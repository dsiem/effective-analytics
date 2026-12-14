import { type SavedFilterServices, writes } from "./workflow";
import { searchId } from "./picker";
import { Command, type Component, UiStruct } from "effect/ui";
import {
  type Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import { Option } from "effect";

import type { Transition } from "@effective-analytics/workbench-ui/transition";
import type * as Browser from "./browser-model";
import {
  clearBrowser,
  refreshBrowser,
  selectBrowser,
  updateBrowser,
} from "./browser-update";
import * as SavedFiltersCommands from "./commands";
import {
  type BrowserMessage,
  savedFilterWrite,
  Message as M,
  type Message,
} from "./messages";
import type { Model } from "./model";

function withBrowser(
  model: Model,
  changed: Transition<
    Browser.Model,
    Message | Component.Noop,
    SavedFilterServices
  >,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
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
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  const changed = writes.update(model.writes, message);
  const next =
    changed.model === model.writes
      ? model
      : { ...model, writes: changed.model };
  const commands = (changed.commands ?? []).map((command) =>
    Command.map(command, savedFilterWrite),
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
        ? [SavedFiltersCommands.FocusSavedFilter.make({ id: searchId })]
        : []),
    ],
  };
}

export function updateSavedFilters(
  model: Model,
  message: Message,
  context: Context,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  const browser = (message: BrowserMessage) =>
    withBrowser(model, updateBrowser(model.browser, message));

  return M.match(message, {
    CloseSavedFilterDialog: () =>
      updateWrites(model, writes.Message.Cancel(), context),
    NewSavedFilter: () =>
      context.filters
        ? updateWrites(
            model,
            writes.Message.New({ input: context.filters }),
            context,
          )
        : { model },
    GotSavedFilterWriteMessage: ({ message }) =>
      updateWrites(model, message, context),
    ApplySavedFilter: ({ savedFilter: { id, title, filters } }) =>
      withBrowser(
        UiStruct.evolve(model, {
          selection: () => Option.some({ id, title, filters }),
          notice: () => "",
        }),
        selectBrowser(model.browser, id),
      ),
    ClearSavedFilter: () =>
      withBrowser(
        UiStruct.evolve(model, { selection: Option.none, notice: () => "" }),
        clearBrowser(model.browser),
      ),
    SetPickerOpen: browser,
    MovedSavedFilterPickerFocus: browser,
    SavedFilterSearchChanged: browser,
    BrowseSavedFilters: browser,
    ShowSavedFilterShortcuts: browser,
    LoadSavedFilterShortcuts: browser,
    LoadedSavedFilterShortcuts: browser,
  });
}

export type Context = { readonly filters: Filters | null };
