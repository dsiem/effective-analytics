import { TicketMount } from "../tickets/mount";
import type { UserIdentity } from "@dsiem/workbench-core/contracts";
import type { DatasetMetadata } from "@dsiem/taxi-contracts/dataset";
import { workspaceFrame } from "@dsiem/workbench-ui/workspace-frame";
import { Option } from "effect";
import { filterError } from "../domain/filters";
import { FilterToolbar } from "../features/filters/toolbar";
import type { SubmitAnalysisRun } from "../features/analysis-runs/commands";
import { AnalysisRunsPage } from "../features/analysis-runs/page";
import { OverviewPage } from "../features/overview/page";
import { TripCommentEditor } from "../features/trips/comment-editor";
import { TripsPage } from "../features/trips/page";
import { GpsPage } from "../features/gps/page";
import {
  Conversation,
  ConversationSurface,
} from "../features/genie/conversation";
import type { Component, Router } from "effect/ui";
import type { ApiClient } from "../lib/api-client";
import type { GenieContext } from "@dsiem/taxi-contracts/genie";
import { icon } from "../ui/icons";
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
  showsExplore,
} from "./route";
import type { H } from "./view-types";

function exploreHeading(h: H, route: AppRoute): Child[] {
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
    TripMap: () => [
      title(
        h,
        "Trip hotspots",
        "See where journeys begin and end, beyond ZIP boundaries.",
        [badge(h, "NYC yellow taxis")],
      ),
    ],
    AnalysisRuns: () => [],
    Genie: () => [],
    NotFound: () => [],
    Tickets: () => [],
  });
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
    if (route._tag === "Tickets")
      return h.div
        .key("tickets")
        .onMount(TicketMount({ demo: import.meta.env?.BASE_URL === "./" }));
    if (!filters && route._tag !== "AnalysisRuns")
      return card(
        h,
        [
          h.h1
            .class("text-lg font-semibold")
            .children("Invalid Explore filters"),
          h.p.class("muted text-sm mt-3 mb-5").children(filterError),
          h.a
            .class("btn")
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
      case "TripMap":
        return GpsPage(h, {
          props: { filters: filters ?? {}, query },
        });
      case "Trips":
        return TripsPage(h, {
          props: {
            query: { filters: filters ?? {}, sort: route.search.sort },
            mobile: layout.mobile,
          },
        });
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
      case "Genie":
        return ConversationSurface(h, { props: { floating: false } });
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
  type PageServices =
    | ApiClient
    | Router.Push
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
        current,
        links: [
          ...navigation.map((item) => ({
            ...item,
            group: "Taxi analytics",
            id: item.path,
            href: AppRoute.print(scopedRoute(item.page, search)),
            current: route._tag === item.page,
          })),
          {
            id: "tickets",
            group: "Operations",
            label: "Ticket triage",
            href: AppRoute.print(AppRoute.Tickets()),
            icon: "layers",
            current: route._tag === "Tickets",
          },
        ],
        layout,
        onLayout: (message) => Message.ChangedLayout({ message }),
        theme: model.theme,
        onTheme: (message) => Message.ChangedTheme({ message }),
        ...(user ? { user } : {}),
        toolbar: explore
          ? [
              ...(filters ? exploreHeading(h, route) : []),
              FilterToolbar(h, {
                props: {
                  route,
                  visit: model.navigationSequence,
                  metadata,
                  saved: model.savedViews,
                },
                onEmit: (action) => Message.SavedViewAction({ action }),
              }),
            ]
          : [],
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
        overlays: explore
          ? [ConversationSurface(h, { props: { floating: true } })]
          : [],
      }),
  });
}
function contextFor(route: AppRoute): GenieContext {
  switch (route._tag) {
    case "Overview":
      return { page: "overview", title: "Trip overview" };
    case "Trips":
      return { page: "trips", title: "Trip records" };
    case "TripMap":
      return { page: "map", title: "GPS pickups" };
    default:
      return { page: "genie", title: "Taxi trip data" };
  }
}
function pageName(route: AppRoute) {
  if (route._tag === "Tickets") return "Ticket triage";
  return (
    navigation.find((item) => item.page === route._tag)?.label ??
    (route._tag === "Genie" ? "Ask Genie" : "Workspace")
  );
}
export function pageTitle(model: Model) {
  const { route } = model;
  return route._tag === "AnalysisRuns" && typeof route.search.run === "number"
    ? `NYC Taxi · Run #${route.search.run} · ${pageName(route)}`
    : `NYC Taxi · ${pageName(route)}`;
}
