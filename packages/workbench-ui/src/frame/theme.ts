import { Schema } from "effect";
import { Command, type Component, UiSchema } from "effect/ui";
import type { Transition } from "../transition.js";

export const ThemePreference = Schema.Literals(["Dark", "Light", "System"]);
export type ThemePreference = typeof ThemePreference.Type;
export const Model = Schema.Struct({ preference: ThemePreference });
export type Model = typeof Model.Type;
export const Message = UiSchema.TaggedEnum({
  SystemThemeChanged: {},
  SelectedPreference: { preference: ThemePreference },
});
export type Message = typeof Message.Type;
export const init = (): Model => ({ preference: "System" });
export class SetTheme extends Command.Service<SetTheme>()(
  "@effective-analytics/workbench-ui/WorkspaceFrame/SetTheme",
  {
    args: { preference: ThemePreference, persist: Schema.Boolean },
  },
) {}
export const restore = (
  model: Model,
  preference: ThemePreference,
): Transition<Model, Component.Noop, SetTheme> => ({
  model: model.preference === preference ? model : { preference },
  commands: [SetTheme.make({ preference, persist: false })],
});
export function update(
  model: Model,
  message: Message,
): Transition<Model, Component.Noop, SetTheme> {
  switch (message._tag) {
    case "SelectedPreference":
      return {
        model: { preference: message.preference },
        commands: [
          SetTheme.make({ preference: message.preference, persist: true }),
        ],
      };
    case "SystemThemeChanged":
      return model.preference === "System"
        ? restore(model, "System")
        : { model };
  }
}
export const systemThemeQuery = "(prefers-color-scheme: dark)";

export function persistThemePreference(
  themeStorageKey: string,
  preference: ThemePreference,
) {
  try {
    localStorage.setItem(themeStorageKey, preference);
  } catch {
    // The selected theme still applies when storage is read-only or unavailable.
  }
}

export function readThemePreference(themeStorageKey: string): ThemePreference {
  try {
    const stored = localStorage.getItem(themeStorageKey);
    if (Schema.is(ThemePreference)(stored)) return stored;
  } catch {
    // The system preference still works when browser storage is unavailable.
  }
  return "System";
}

export function applyTheme(preference: ThemePreference) {
  const dark =
    preference === "Dark" ||
    (preference === "System" && matchMedia(systemThemeQuery).matches);
  document.documentElement.classList.toggle("dark", dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      getComputedStyle(document.documentElement)
        .getPropertyValue("--wb-canvas")
        .trim(),
    );
}
