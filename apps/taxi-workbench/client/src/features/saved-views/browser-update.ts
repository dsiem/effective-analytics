import type { SavedViewServices } from "./workflow";
import { searchId } from "./picker";
import type { Component } from "effect/ui";
import { AsyncResult } from "effect/reactivity";
import { Result, Option } from "effect";
import { UiStruct } from "effect/ui";
import type { Transition } from "@effective-analytics/workbench-ui/transition";
import type { Model } from "./browser-model";
import * as SavedViewsCommands from "./commands";
import {
  BrowserMessage as M,
  type BrowserMessage,
  type Message,
} from "./messages";
import { rememberRecent } from "./picker";
import { search } from "./workflow";

const loadedOrIdle = <A>(data: Option.Option<A>) =>
  Option.match(data, {
    onNone: AsyncResult.initial,
    onSome: AsyncResult.success,
  });

function loadShortcuts(
  model: Model,
  removedId: string | null = null,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  const version = model.shortcutVersion + 1;
  return {
    model: UiStruct.evolve(model, {
      shortcutVersion: () => version,
      shortcuts: (shortcuts) => AsyncResult.waiting(shortcuts),
    }),
    commands: [
      SavedViewsCommands.LoadSavedViewShortcuts.make({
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
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  const unchanged = () => ({ model });
  return M.match(message, {
    MovedSavedViewPickerFocus: ({ id }) => ({
      model,
      commands: [SavedViewsCommands.FocusSavedView.make({ id })],
    }),
    CompletedPersistRecentSavedViews: unchanged,
    CompletedRememberRecentSavedView: unchanged,
    CompletedFocusSavedViewSearch: unchanged,
    SetPickerOpen: ({ open }) => {
      if (open === model.pickerOpen) return { model };
      return open
        ? loadShortcuts({ ...model, pickerOpen: true, pickerMode: "Quick" })
        : clearBrowser(model);
    },
    SavedViewSearchChanged: ({ value }) => ({
      model: {
        ...model,
        pickerMode: value ? ("Search" as const) : ("Quick" as const),
        query: value.slice(0, 200),
      },
    }),
    BrowseSavedViews: () => ({
      model: { ...model, pickerMode: "Browse" as const, query: "" },
      commands: [SavedViewsCommands.FocusSavedView.make({ id: searchId })],
    }),
    ShowSavedViewShortcuts: () => ({
      model: { ...model, pickerMode: "Quick" as const, query: "" },
      commands: [SavedViewsCommands.FocusSavedView.make({ id: searchId })],
    }),
    LoadSavedViewShortcuts: () => loadShortcuts(model),
    LoadedSavedViewShortcuts: ({ version, result, recentIds }) => {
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
              SavedViewsCommands.PersistRecentSavedViews.make({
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
): Transition<Model, Message | Component.Noop, SavedViewServices> {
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
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  const closed = clearBrowser({
    ...model,
    recentIds: rememberRecent(model.recentIds, id),
  });
  return {
    ...closed,
    commands: [
      ...(closed.commands ?? []),
      SavedViewsCommands.RememberRecentSavedView.make({
        id,
        fallback: model.recentIds,
      }),
    ],
  };
}

export function clearBrowser(
  model: Model,
): Transition<Model, Message | Component.Noop, SavedViewServices> {
  return invalidatePicker({ ...model, pickerOpen: false });
}
