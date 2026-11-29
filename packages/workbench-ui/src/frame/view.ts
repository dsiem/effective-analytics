import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { DialogTrigger, Tooltip } from "@effect/ui-kit";
import type { H } from "../primitives.js";
import { icon, type IconName } from "./icons.js";
import { button } from "./button.js";
import { dialog } from "./dialog.js";
import * as Layout from "./layout.js";
import * as Theme from "./theme.js";
import { themeSelector } from "./theme-view.js";
export type FrameBrand = {
  readonly name: string;
  readonly description: string;
  readonly href: string;
  readonly icon: IconName;
  readonly ariaLabel?: string;
};
export type FrameLink = {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly icon: IconName;
  readonly current: boolean;
};
export type FrameNavigation = {
  readonly brand: FrameBrand;
  readonly links: readonly FrameLink[];
  readonly current: string;
  readonly navigationLabel?: string;
  readonly user?: { readonly name: string; readonly email?: string | null };
};

export type FrameOptions<M, R = never> = FrameNavigation & {
  readonly layout: Layout.Model;
  readonly onLayout: (message: Layout.Message) => M;
  readonly theme: Theme.Model;
  readonly onTheme: (message: Theme.Message) => M;
  readonly controls?: View.Children<M, R>;
  readonly footer?: View.Children<M, R>;
  readonly headerActions?: View.Children<M, R>;
  readonly toolbar?: View.Children<M, R>;
  readonly content: View.Children<M, R>;
  readonly overlays?: View.Children<M, R>;
  readonly contentLandmark?: "main" | "div";
};

function sidebar<M, R = never>(h: H<M>, options: FrameOptions<M, R>) {
  const { layout, brand, user, onLayout } = options;
  const initials =
    user?.name
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() ?? "";
  const tip = (
    id: string,
    text: string,
    element:
      | Html.Element<M, never, Html.EventsOf<"a">, HTMLAnchorElement, "a">
      | Html.Element<
          M,
          never,
          Html.EventsOf<"button">,
          HTMLButtonElement,
          "button"
        >,
  ) =>
    Tooltip(h, {
      key: id,
      props: {
        open: layout.tooltip === id,
        describesTrigger: id === "profile",
        side: "right",
        sideOffset: 8,
      },
      onEmit: {
        RequestedOpen: () => onLayout(Layout.Message.OpenedTooltip({ id })),
        RequestedClose: () => onLayout(Layout.Message.ClosedTooltip({ id })),
      },
      view: (parts) =>
        h.div
          .class("tooltip-anchor")
          .children(
            parts.trigger(element),
            parts
              .positioner(h.div.class("tooltip-positioner"))
              .children(
                parts.popup(h.div.class("tooltip-panel")).children(text),
              ),
          ),
    });
  const collapsed = !layout.sidebar && !layout.mobile;
  const profileLabel = user
    ? user.name + (user.email ? " · " + user.email : "")
    : "";
  const profile =
    user &&
    h.button
      .attr("type", "button")
      .attr("aria-label", "Signed in as " + user.name)
      .attr("title", collapsed ? undefined : profileLabel)
      .class("profile")
      .children(
        h.span.class("avatar").children(initials),
        h.div
          .class("sidebar-label min-w-0")
          .children(
            h.p.class("text-sm font-medium truncate").children(user.name),
            user.email &&
              h.p.class("muted text-xs truncate").children(user.email),
          ),
      );
  return h.nav
    .id("main-navigation")
    .attr("aria-label", options.navigationLabel ?? "Main navigation")
    .class("sidebar", collapsed && "collapsed")
    .children(
      h.a
        .attr("href", brand.href)
        .class("sidebar-brand")
        .attr("autofocus", layout.mobile ? "" : undefined)
        .attr("aria-label", brand.ariaLabel ?? brand.name)
        .children(
          h.span.class("icon-tile").children(icon(h, brand.icon)),
          h.div
            .class("sidebar-label")
            .children(
              h.p.class("font-semibold text-sm").children(brand.name),
              h.p.class("muted text-xs").children(brand.description),
            ),
        ),
      layout.mobile &&
        button(h, {
          label: icon(h, "x"),
          onClick: onLayout(Layout.Message.CloseNavigation()),
          className: "sidebar-close",
          size: "icon",
          variant: "ghost",
        }).attr("aria-label", "Close navigation"),
      h.div.class("sidebar-group").children(
        h.p.class("sidebar-section-label sidebar-label").children("Workspace"),
        options.links.map((item) => {
          const link = h.a
            .key(item.id)
            .attr("href", item.href)
            .attr("aria-current", item.current ? "page" : undefined)
            .class("nav-link")
            .attr("aria-label", item.label)
            .children(
              h.span.class("nav-icon").children(icon(h, item.icon)),
              h.span.class("sidebar-label").children(item.label),
            );
          return collapsed ? tip(item.id, item.label, link) : link;
        }),
      ),
      options.controls ?? [],
      h.div
        .class("sidebar-bottom")
        .children(
          themeSelector(h, options.theme, collapsed, options.onTheme),
          options.footer ?? [],
          profile &&
            (collapsed ? tip("profile", profileLabel, profile) : profile),
        ),
    );
}
export function workspaceFrame<M, R = never>(
  h: H<M>,
  options: FrameOptions<M, R>,
) {
  const { layout } = options;
  const content = options.contentLandmark === "div" ? h.div : h.main;
  const label = layout.mobile
    ? layout.mobileNavigation
      ? "Close navigation"
      : "Open navigation"
    : layout.sidebar
      ? "Collapse sidebar"
      : "Expand sidebar";
  const toggle = options.onLayout(Layout.Message.ToggleSidebar());
  const navigation = button(h, {
    label: icon(h, layout.mobile ? "menu" : "panel-left"),
    className: "workspace-navigation",
    size: "icon",
    variant: "ghost",
  })
    .id("navigation-trigger")
    .attr("aria-label", label);
  const navigationButton = layout.mobile
    ? DialogTrigger(h, {
        element: navigation,
        props: { open: layout.mobileNavigation, popupId: "mobile-navigation" },
        onPress: toggle,
      })
    : navigation
        .attrs({
          "aria-expanded": String(layout.sidebar),
          "aria-controls": "main-navigation",
        })
        .on("click", toggle);
  return h.div.class("workspace").children(
    !layout.mobile && sidebar(h, options),
    h.div.class("workspace-main").children(
      h.header.class("workspace-header").children(
        navigationButton,
        h.nav
          .attr("aria-label", "Breadcrumb")
          .class("workspace-path")
          .children(
            h.ol.children(
              h.li
                .class("workspace-path-parent")
                .children(
                  h.a
                    .attr("href", options.brand.href)
                    .children(options.brand.name),
                  icon(h, "chevron-right"),
                ),
              h.li.attr("aria-current", "page").children(options.current),
            ),
          ),
        options.headerActions ?? [],
      ),
      content
        .class("workspace-content")
        .children(options.toolbar ?? [], options.content),
    ),
    layout.mobile &&
      layout.mobileNavigation &&
      dialog(h, {
        id: "mobile-navigation",
        onClose: options.onLayout(Layout.Message.CloseNavigation()),
        className: "dialog-panel sheet sidebar-dialog",
        children: (title) => [
          title.class("sr-only").children("Sidebar"),
          sidebar(h, options),
        ],
      }),
    options.overlays ?? [],
  );
}
