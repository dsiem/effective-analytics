import { type SavedFilterServices, search } from "./workflow";
import { searchId, rememberRecent } from "./picker";
import { type Component, UiStruct } from "effect/ui";
import { AsyncResult } from "effect/reactivity";
import { Result, Option } from "effect";
import type { Transition } from "@effective-analytics/workbench-ui/transition";
import type { Model } from "./browser-model";
import * as SavedFiltersCommands from "./commands";
import {
  BrowserMessage as M,
  type BrowserMessage,
  type Message,
} from "./messages";

const loadedOrIdle = <A>(data: Option.Option<A>) =>
  Option.match(data, {
    onNone: AsyncResult.initial,
    onSome: AsyncResult.success,
  });

function loadShortcuts(
  model: Model,
  removedId: string | null = null,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  const version = model.shortcutVersion + 1;
  return {
    model: UiStruct.evolve(model, {
      shortcutVersion: () => version,
      shortcuts: (shortcuts) => AsyncResult.waiting(shortcuts),
    }),
    commands: [
      SavedFiltersCommands.LoadSavedFilterShortcuts.make({
        version,
        fallback: model.recentIds,
        removedId,
      }),
    ],
  };
}

function invalidatePicker(model: Model) {
  return {
    model: UiStruct.evolve(model, {
      query: "",
      pickerMode: "Quick",
      shortcutVersion: model.shortcutVersion + 1,
      shortcuts: AsyncResult.isWaiting(model.shortcuts)
        ? loadedOrIdle(AsyncResult.value(model.shortcuts))
        : model.shortcuts,
    }),
  };
}

export function updateBrowser(
  model: Model,
  message: BrowserMessage,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  return M.match(message, {
    MovedSavedFilterPickerFocus: ({ id }) => ({
      model,
      commands: [SavedFiltersCommands.FocusSavedFilter.make({ id })],
    }),
    SetPickerOpen: ({ open }) => {
      if (open === model.pickerOpen) return { model };
      return open
        ? loadShortcuts({ ...model, pickerOpen: true, pickerMode: "Quick" })
        : clearBrowser(model);
    },
    SavedFilterSearchChanged: ({ value }) => ({
      model: {
        ...model,
        pickerMode: value ? ("Search" as const) : ("Quick" as const),
        query: value.slice(0, 200),
      },
    }),
    BrowseSavedFilters: () => ({
      model: { ...model, pickerMode: "Browse" as const, query: "" },
      commands: [SavedFiltersCommands.FocusSavedFilter.make({ id: searchId })],
    }),
    ShowSavedFilterShortcuts: () => ({
      model: { ...model, pickerMode: "Quick" as const, query: "" },
      commands: [SavedFiltersCommands.FocusSavedFilter.make({ id: searchId })],
    }),
    LoadSavedFilterShortcuts: () => loadShortcuts(model),
    LoadedSavedFilterShortcuts: ({ version, result, recentIds }) => {
      if (version !== model.shortcutVersion || !model.pickerOpen)
        return { model };
      const loaded = result._tag === "Success";
      return {
        model: {
          ...model,
          recentIds: loaded ? recentIds : model.recentIds,
          shortcuts: Result.match(result, {
            onSuccess: AsyncResult.success,
            onFailure: AsyncResult.fail,
          }),
        },
        commands: loaded
          ? [
              SavedFiltersCommands.PersistRecentSavedFilters.make({
                ids: recentIds,
              }),
            ]
          : [],
      };
    },
  });
}

export function refreshBrowser(
  model: Model,
  removedId: string | null = null,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  const next = removedId
    ? { ...model, recentIds: model.recentIds.filter((id) => id !== removedId) }
    : model;
  if (!next.pickerOpen) return { model: next };
  const shortcuts = loadShortcuts(next, removedId);
  if (next.pickerMode === "Quick") return shortcuts;
  return {
    model: shortcuts.model,
    commands: [...(shortcuts.commands ?? []), search.refresh.make()],
  };
}

export function selectBrowser(
  model: Model,
  id: string,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  const closed = clearBrowser({
    ...model,
    recentIds: rememberRecent(model.recentIds, id),
  });
  return {
    ...closed,
    commands: [
      ...(closed.commands ?? []),
      SavedFiltersCommands.RememberRecentSavedFilter.make({
        id,
        fallback: model.recentIds,
      }),
    ],
  };
}

export function clearBrowser(
  model: Model,
): Transition<Model, Message | Component.Noop, SavedFilterServices> {
  return invalidatePicker({ ...model, pickerOpen: false });
}
