import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { DialogTrigger, Tooltip } from "effect/ui/kit";
import type { H } from "../primitives.js";
import { icon, type IconName } from "./icons.js";
import { button } from "./button.js";
import { dialog } from "./dialog.js";
import { Profile } from "./profile.js";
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

function sidebar<M, R = never>(
  h: H<M>,
  options: FrameOptions<M, R>,
  navigationButton?: View.Content<M, R>,
) {
  const { layout, brand, user, onLayout } = options;
  const tip = (
    id: string,
    text: string,
    element: Html.Element<M, never, Html.EventsOf<"a">, HTMLAnchorElement, "a">,
  ) =>
    Tooltip(h, {
      key: id,
      props: {
        open: layout.tooltip === id,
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
  const brandLink = h.a
    .attr("href", brand.href)
    .class("sidebar-brand")
    .attr("aria-label", brand.ariaLabel ?? brand.name)
    .children(
      h.span.class("icon-tile").children(icon(h, brand.icon)),
      h.span
        .class("sidebar-label")
        .children(
          h.span.class("sidebar-brand-name").children(brand.name),
          brand.description.length > 0 &&
            h.span.class("muted text-xs").children(brand.description),
        ),
    );
  return h.nav
    .id("main-navigation")
    .attr("aria-label", options.navigationLabel ?? "Main navigation")
    .class("sidebar", collapsed && "collapsed")
    .children(
      h.div.class("sidebar-top").children(
        brandLink,
        layout.mobile
          ? [
              themeSelector(h, options.theme, options.onTheme),
              button(h, {
                label: icon(h, "x"),
                onClick: onLayout(Layout.Message.CloseNavigation()),
                size: "icon",
                variant: "ghost",
              }).attr("aria-label", "Close navigation"),
            ]
          : navigationButton,
      ),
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
          options.footer ?? [],
          user && Profile(h, { props: { ...user, collapsed } }),
        ),
    );
}
export function workspaceFrame<M, R = never>(
  h: H<M>,
  options: FrameOptions<M, R>,
) {
  const { layout } = options;
  const activeLink = options.links.find((link) => link.current);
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
          "aria-expanded": layout.sidebar ? "true" : "false",
          "aria-controls": "main-navigation",
        })
        .on("click", toggle);
  return h.div.class("workspace").children(
    !layout.mobile && sidebar(h, options, navigationButton),
    h.div.class("workspace-main").children(
      h.header.class("workspace-header").children(
        layout.mobile && navigationButton,
        activeLink &&
          h.span
            .class("workspace-page-icon")
            .children(icon(h, activeLink.icon)),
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
        h.div
          .class("workspace-header-actions")
          .children(
            !layout.mobile && themeSelector(h, options.theme, options.onTheme),
            options.headerActions ?? [],
          ),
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
        initialFocus: false,
        children: (title) => [
          title.class("sr-only").children("Sidebar"),
          sidebar(h, options),
        ],
      }),
    options.overlays ?? [],
  );
}
