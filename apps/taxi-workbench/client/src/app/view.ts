import type { UserIdentity } from "@effective-analytics/workbench-core/contracts";
import type { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import { workspaceFrame } from "@effective-analytics/workbench-ui/workspace-frame";
import { PatternsPage } from "../features/patterns/page";
import { Settings as PatternSettings } from "../features/patterns/model";
import { Option, Struct } from "effect";
import { filterError } from "../domain/filters";
import { FilterToolbar } from "../features/filters/toolbar";
import type { SubmitAnalysisRun } from "../features/analysis-runs/commands";
import { AnalysisRunsPage } from "../features/analysis-runs/page";
import { OverviewPage } from "../features/overview/page";
import { TripCommentEditor } from "../features/trips/comment-editor";
import { TripsPage } from "../features/trips/page";
import { atlasPage } from "../features/gps/atlas/page";
import { segmentedControlClasses } from "@effective-analytics/workbench-ui";
import { GpsPage } from "../features/gps/page";
import {
  Conversation,
  ConversationSurface,
} from "../features/genie/conversation";
import type { Component, Router } from "effect/ui";
import type { ApiClient } from "../lib/api-client";
import type { GenieContext } from "@effective-analytics/taxi-contracts/genie";
import { icon } from "@effective-analytics/ui-controls";
import { badge, button, card, type Child, title } from "../ui/primitives";
import { Message } from "./message";
import { type Model, navigation } from "./model";
import {
  AppRoute,
  analysisScreen,
  appliedFilters,
  routeQuery,
  scopedRoute,
  scopeSearch,
  showsAtlas,
  showsExplore,
  tripSettings,
} from "./route";
import type { H } from "./view-types";

function pageHeading(h: H, route: AppRoute): Child[] {
  return AppRoute.match(route, {
    Overview: () => [
      title(h, "Trip overview", "Trip activity, fares, and pickup patterns."),
    ],
    Trips: () => [
      title(
        h,
        "Trip records",
        "Inspect individual journeys, fares, and trip comments.",
      ),
    ],
    Patterns: () => [
      title(
        h,
        "Trip patterns",
        "Explore how fares, distances and travel times fit together.",
      ),
    ],
    TripMap: () =>
      showsAtlas(route)
        ? [
            title(
              h,
              "Taxi atlas",
              "Explore a day through taxi activity, trip times, and connections.",
              [badge(h, "NYC yellow taxis · Jan–Feb 2016")],
            ),
          ]
        : [
            title(
              h,
              "Trip hotspots",
              "See where journeys begin and end, beyond ZIP boundaries.",
              [badge(h, "NYC yellow taxis")],
            ),
          ],
    AnalysisRuns: () => [],
    NotFound: () => [],
  });
}

function mapNavigation(h: H, route: AppRoute) {
  const search = scopeSearch(route);
  const atlas = showsAtlas(route);
  return h.nav
    .class("mb-4")
    .attr("aria-label", "Map views")
    .children(
      h.div.class(`inline-flex ${segmentedControlClasses.group}`).children(
        h.a
          .class(segmentedControlClasses.option)
          .attr("href", AppRoute.print(AppRoute.TripMap({ search })))
          .attr("aria-current", atlas ? "false" : "page")
          .children("GPS hotspots"),
        h.a
          .class(segmentedControlClasses.option)
          .attr(
            "href",
            AppRoute.print(
              AppRoute.TripMap({ search: { ...search, map: "atlas" } }),
            ),
          )
          .attr("aria-current", atlas ? "page" : "false")
          .children("Taxi atlas"),
      ),
    );
}

export function view(
  h: H,
  model: Model,
  metadata: typeof DatasetMetadata.Type | null,
  user: typeof UserIdentity.Type | null,
) {
  const { route, layout } = model;
  const query = routeQuery(route);
  const filters = Option.getOrNull(appliedFilters(route));
  const explore = showsExplore(route);
  const search = scopeSearch(route);
  function page() {
    if (showsAtlas(route)) return atlasPage(h);
    if (!filters && route._tag !== "AnalysisRuns")
      return card(
        h,
        [
          h.h1
            .class("text-lg font-semibold")
            .children("Invalid Explore filters"),
          h.p.class("wb-muted text-sm mt-3 mb-5").children(filterError),
          h.a
            .class("wb-btn")
            .attr("href", AppRoute.printPath(route))
            .children("Clear invalid filters"),
        ],
        "p-8",
      ).attr("role", "alert");
    switch (route._tag) {
      case "Overview":
        return OverviewPage(h, {
          props: { filters: filters ?? {}, mobile: layout.mobile },
        });
      case "Patterns":
        return PatternsPage(h, {
          props: {
            filters: filters ?? {},
            settings: Struct.pick(
              route.search,
              Struct.keys(PatternSettings.fields),
            ),
          },
        });
      case "TripMap":
        return GpsPage(h, {
          props: { filters: filters ?? {}, query },
        });
      case "Trips": {
        const table = tripSettings(route);
        if (Option.isNone(table))
          return card(
            h,
            [
              h.h2
                .class("text-lg font-semibold")
                .children("Invalid table settings"),
              h.p
                .class("wb-muted text-sm mt-3 mb-5")
                .children(
                  "The filters or sort order in this link could not be read. Clear them to keep exploring the same date range and pickup ZIP.",
                ),
              h.a
                .class("wb-btn")
                .attr(
                  "href",
                  AppRoute.print(
                    AppRoute.Trips({
                      search: { ...search, sort: route.search.sort },
                    }),
                  ),
                )
                .children("Clear table settings"),
            ],
            "p-8",
          ).attr("role", "alert");
        const { preview = "", ...warehouse } = table.value;
        return TripsPage(h, {
          props: {
            query: {
              filters: filters ?? {},
              sort: route.search.sort,
              ...warehouse,
            },
            preview,
          },
        });
      }
      case "AnalysisRuns": {
        const screen = analysisScreen(route);
        const runId = typeof screen === "number" ? screen : null;
        return AnalysisRunsPage(h, {
          key: String(screen),
          props: {
            run: runId,
            invalidLink: screen === "invalid",
            visit: model.runAccessVisit,
            filters: filters ?? {},
            metadata,
          },
        });
      }
      case "NotFound":
        return h.p
          .class("text-center py-20")
          .children(
            "Page not found. ",
            h.a
              .attr("href", AppRoute.print(AppRoute.Overview()))
              .class("underline")
              .children("Back to overview"),
          );
    }
  }
  const current = pageName(route);
  const run = route._tag === "AnalysisRuns" ? analysisScreen(route) : null;
  type PageServices =
    | ApiClient
    | Router.Push
    | Router.PatchSearch
    | SubmitAnalysisRun
    | Component.Shared.Of<typeof Conversation>
    | Component.Headless.Requirements<typeof TripCommentEditor>;
  return Conversation<Message, PageServices>(h, {
    props: { mobile: layout.mobile, filters, fallback: contextFor(route) },
    onEmit: { Opened: () => Message.OpenedGenie() },
    view: (conversation) =>
      workspaceFrame<Message, PageServices>(h, {
        brand: {
          name: "NYC Taxi",
          description: "",
          href: AppRoute.print(scopedRoute("Overview", search)),
          icon: "car-taxi-front",
          ariaLabel: "NYC Taxi overview",
        },
        current: typeof run === "number" ? `Run #${run}` : current,
        breadcrumbParents:
          typeof run === "number"
            ? [
                {
                  label: current,
                  href: AppRoute.print(scopedRoute("AnalysisRuns", search)),
                },
              ]
            : [],
        links: navigation.map((item) => ({
          ...item,
          id: item.path,
          href: AppRoute.print(
            ((route._tag === "Trips" || route._tag === "Patterns") &&
              item.page === route._tag) ||
              (route._tag === "TripMap" && item.page === "TripMap")
              ? route
              : scopedRoute(item.page, search),
          ),
          current: route._tag === item.page,
        })),
        layout,
        onLayout: (message) => Message.ChangedLayout({ message }),
        theme: model.theme,
        onTheme: (message) => Message.ChangedTheme({ message }),
        ...(user ? { user } : {}),
        toolbar: [
          ...(filters || showsAtlas(route) ? pageHeading(h, route) : []),
          ...(route._tag === "TripMap" ? [mapNavigation(h, route)] : []),
          ...(explore
            ? [
                FilterToolbar(h, {
                  props: {
                    route,
                    visit: model.filterVisit,
                    metadata,
                    saved: model.savedViews,
                  },
                  onEmit: (action) => Message.SavedViewAction({ action }),
                }),
              ]
            : []),
        ],
        content: [
          TripCommentEditor<
            Message,
            PageServices | Component.Shared.Of<typeof TripCommentEditor>
          >(h, {
            props: {},
            view: () => page(),
          }),
        ],
        headerActions: explore
          ? [
              conversation.trigger(
                button(h, {
                  label: h.span
                    .class("inline-flex items-center gap-2")
                    .children(icon(h, "sparkles"), "Ask Genie"),
                  disabled: !filters,
                  variant: "primary",
                }).id("genie-trigger"),
              ),
            ]
          : [],
        companion: [ConversationSurface(h, { props: { visible: explore } })],
      }),
  });
}
function contextFor(route: AppRoute): GenieContext {
  switch (route._tag) {
    case "Overview":
      return { page: "overview", title: "Trip overview" };
    case "Patterns":
      return { page: "patterns", title: "Trip patterns" };
    case "Trips":
      return { page: "trips", title: "Trip records" };
    case "TripMap":
      return { page: "map", title: "GPS pickups" };
    default:
      return { page: "genie", title: "Taxi trip data" };
  }
}
function pageName(route: AppRoute) {
  return (
    navigation.find((item) => item.page === route._tag)?.label ?? "Workspace"
  );
}
export function pageTitle(model: Model) {
  const { route } = model;
  if (showsAtlas(route)) return "NYC Taxi · Taxi atlas";
  return route._tag === "AnalysisRuns" && typeof route.search.run === "number"
    ? `NYC Taxi · Run #${route.search.run} · ${pageName(route)}`
    : `NYC Taxi · ${pageName(route)}`;
}
