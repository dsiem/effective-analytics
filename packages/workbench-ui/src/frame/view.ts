import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { DialogTrigger, Tooltip } from "effect/ui/kit";
import type { H } from "../primitives.js";
import { icon, type IconName } from "@dsiem/ui-controls";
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
  readonly section?: string;
  readonly nested?: boolean;
  readonly count?: number;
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
  readonly breadcrumbParents?: readonly Pick<FrameLink, "label" | "href">[];
  readonly navigationLabel?: string;
  readonly workspaceProfile?: {
    readonly name: string;
    readonly subtitle: string;
    readonly detail: string;
  };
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
  readonly companion?: View.Children<M, R>;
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
          .class("wb-tooltip-anchor")
          .children(
            parts.trigger(element),
            parts
              .positioner(h.div)
              .children(
                parts.popup(h.div.class("wb-tooltip-panel")).children(text),
              ),
          ),
    });
  const collapsed = !layout.sidebar && !layout.mobile;
  const brandLink = h.a
    .attr("href", brand.href)
    .class("wb-sidebar-brand")
    .attr("aria-label", brand.ariaLabel ?? brand.name)
    .children(
      h.span.class("wb-icon-tile").children(icon(h, brand.icon)),
      h.span
        .class("wb-sidebar-label")
        .children(
          h.span.class("wb-sidebar-brand-name").children(brand.name),
          brand.description.length > 0 &&
            h.span.class("wb-caption").children(brand.description),
        ),
    );
  return h.nav
    .id("main-navigation")
    .attr("aria-label", options.navigationLabel ?? "Main navigation")
    .class("wb-sidebar", collapsed && "wb-collapsed")
    .children(
      h.div.class("wb-sidebar-top").children(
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
      h.div.class("wb-sidebar-group").children(
        options.links[0]?.section !== "" &&
          h.p
            .class("wb-sidebar-section-label wb-sidebar-label")
            .children(options.links[0]?.section ?? "Workspace"),
        options.links.flatMap((item, index) => {
          const label =
            item.count === undefined
              ? item.label
              : item.label + " · " + item.count;
          const link = h.a
            .key(item.id)
            .attr("href", item.href)
            .attr("aria-current", item.current ? "page" : undefined)
            .class("wb-nav-link", item.nested && "wb-nav-child")
            .attr("aria-label", label)
            .attr("title", collapsed ? undefined : item.label)
            .children(
              h.span.class("wb-nav-icon").children(icon(h, item.icon)),
              h.span.class("wb-sidebar-label").children(item.label),
              item.count !== undefined &&
                h.span
                  .class("wb-sidebar-label", "wb-nav-count")
                  .children(String(item.count)),
            );
          return [
            index > 0 &&
              item.section &&
              h.p
                .class(
                  "wb-sidebar-section-label",
                  "wb-sidebar-label",
                  "wb-nav-section",
                )
                .children(item.section),
            collapsed ? tip(item.id, label, link) : link,
          ];
        }),
      ),
      options.controls ?? [],
      h.div.class("wb-sidebar-bottom").children(
        options.footer ?? [],
        user &&
          Profile(h, {
            props: {
              name: user.name,
              label: "Signed in as " + user.name,
              subtitle: user.email,
              collapsed,
            },
          }),
        options.workspaceProfile &&
          Profile(h, {
            props: {
              ...options.workspaceProfile,
              label: options.workspaceProfile.name + " workspace",
              collapsed,
            },
          }),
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
  return h.div.class("wb-workspace").children(
    !layout.mobile && sidebar(h, options, navigationButton),
    h.div.class("wb-workspace-main").children(
      h.header.class("wb-workspace-header").children(
        layout.mobile && navigationButton,
        activeLink &&
          h.span
            .class("wb-workspace-page-icon")
            .children(icon(h, activeLink.icon)),
        h.nav
          .attr("aria-label", "Breadcrumb")
          .class("wb-workspace-path")
          .children(
            h.ol.children(
              [
                { label: options.brand.name, href: options.brand.href },
                ...(options.breadcrumbParents ?? []),
              ].map(({ label, href }) =>
                h.li
                  .class("wb-workspace-path-parent")
                  .children(
                    h.a.attr("href", href).children(label),
                    icon(h, "chevron-right"),
                  ),
              ),
              h.li.attr("aria-current", "page").children(options.current),
            ),
          ),
        h.div
          .class("wb-workspace-header-actions")
          .children(
            !layout.mobile && themeSelector(h, options.theme, options.onTheme),
            options.headerActions ?? [],
          ),
      ),
      content
        .class("wb-workspace-content")
        .children(options.toolbar ?? [], options.content),
      options.companion ?? [],
    ),
    layout.mobile &&
      layout.mobileNavigation &&
      dialog(h, {
        id: "mobile-navigation",
        onClose: options.onLayout(Layout.Message.CloseNavigation()),
        className: "wb-dialog-panel wb-sheet wb-sidebar-dialog",
        initialFocus: false,
        children: (title) => [
          title.class("wb-visually-hidden").children("Sidebar"),
          sidebar(h, options),
        ],
      }),
    options.overlays ?? [],
  );
}
