import { Context, Effect, Layer } from "effect";
import { HtmlSubscription } from "effect/ui/html";
import * as Layout from "./layout.js";
import * as Theme from "./theme.js";

const compactScreen =
  "(max-width: 767px), (pointer: coarse) and (max-height: 500px) and (orientation: landscape)";

export const readFramePreferences = (themeStorageKey: string) => ({
  sidebar: !document.cookie.split("; ").includes("sidebar_state=false"),
  mobile: matchMedia(compactScreen).matches,
  themePreference: Theme.readThemePreference(themeStorageKey),
});

export function frameSubscriptions<M>(
  layout: (message: Layout.Message) => M,
  theme: (message: Theme.Message) => M,
) {
  return [
    HtmlSubscription.shortcuts([
      { key: "b", mod: true, message: layout(Layout.Message.ToggleSidebar()) },
    ]),
    HtmlSubscription.onMediaQuery(compactScreen, (mobile) =>
      layout(Layout.Message.Resized({ mobile })),
    ),
    HtmlSubscription.onMediaQuery(
      Theme.systemThemeQuery,
      theme(Theme.Message.SystemThemeChanged()),
    ),
  ];
}

export class FrameBrowser extends Context.Service<
  FrameBrowser,
  {
    readonly readPreferences: () => ReturnType<typeof readFramePreferences>;
    readonly persistSidebar: (open: boolean) => void;
    readonly setTheme: (
      preference: Theme.ThemePreference,
      persist: boolean,
    ) => void;
  }
>()("@dsiem/workbench-ui/WorkspaceFrame/FrameBrowser") {
  static readonly layer = ({
    themeStorageKey,
  }: {
    readonly themeStorageKey: string;
  }) =>
    Layer.succeed(FrameBrowser, {
      readPreferences: () => readFramePreferences(themeStorageKey),
      persistSidebar: (open) => {
        document.cookie = `sidebar_state=${open}; path=/; max-age=604800; SameSite=Lax`;
      },
      setTheme: (preference, persist) => {
        Theme.applyTheme(preference);
        if (persist) Theme.persistThemePreference(themeStorageKey, preference);
      },
    });
}
export const frameCommands = Layer.merge(
  Layout.PersistSidebar.toLayer(
    FrameBrowser.useSync(
      (browser) =>
        ({ open }) =>
          Effect.sync(() => {
            browser.persistSidebar(open);
          }),
    ),
  ),
  Theme.SetTheme.toLayer(
    FrameBrowser.useSync(
      (browser) =>
        ({ preference, persist }) =>
          Effect.sync(() => {
            browser.setTheme(preference, persist);
          }),
    ),
  ),
);
