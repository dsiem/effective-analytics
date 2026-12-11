import { Router } from "effect/ui";
import { Html, BrowserHost } from "effect/ui/html";
import {
  HtmlPlay,
  TestGlobalEvents,
  TestMediaQueries,
} from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { FrameBrowser } from "@effective-analytics/workbench-ui/workspace-frame";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Workbench } from "../src/app/component";
import { AppRoute } from "../src/app/route";
import { ApiClient } from "../src/lib/api-client";
import { enrichedTrip, tripPreviewResponse } from "./trip-fixture";

const preferences = {
  sidebar: true,
  mobile: false,
  themePreference: "System" as const,
};
export function playWorkbench() {
  return HtmlPlay.make(
    Workbench,
    Effect.map(Router.props(AppRoute), (props) => ({
      ...props,
      ...preferences,
    })),
  );
}
export function runPlay<A, E>(
  url: string,
  run: Effect.Effect<
    A,
    E,
    | TestHost.TestHost
    | import("effect/Scope").Scope
    | ApiClient
    | Router.Services
    | FrameBrowser
  >,
  respond?: (url: URL, method: string) => Response | undefined,
) {
  const httpClient = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const custom = respond?.(url, request.method);
      if (custom) return HttpClientResponse.fromWeb(request, custom);
      let data: unknown;
      switch (url.pathname) {
        case "/api/metadata":
          data = { from: "2016-01-03", to: "2016-02-25", trips: 21932 };
          break;
        case "/api/me":
          data = { name: "Tester", email: null };
          break;
        case "/api/trips":
          data = tripPreviewResponse([enrichedTrip]).json;
          break;
        case "/api/trip-details":
          data = enrichedTrip;
          break;
        case "/api/trip-comment-counts":
          data = {};
          break;
        case "/api/trip-comments":
        case "/api/saved-views":
          data = { rows: [], nextCursor: null };
          break;
        default:
          throw new Error("Unhandled fixture request " + request.url);
      }
      return HttpClientResponse.fromWeb(request, Response.json(data));
    }),
  );
  return run.pipe(
    Effect.scoped,
    Effect.provide([
      TestHost.layer(),
      TestGlobalEvents.layer,
      TestMediaQueries.layer,
      Layer.succeed(Html.Host, { ...BrowserHost.htmlHost, focus: () => {} }),
      Router.memory({ routes: AppRoute, url }),
      Layer.effect(
        ApiClient,
        HttpApiClient.makeWith(AppApi, {
          httpClient,
          baseUrl: "http://fixture.test",
        }),
      ),
      Layer.succeed(FrameBrowser, {
        readPreferences: () => preferences,
        persistSidebar: () => {},
        setTheme: () => {},
      }),
    ]),
    Effect.runPromise,
  );
}
