import { Router } from "effect/ui";
import {
  HtmlPlay,
  TestGlobalEvents,
  TestMediaQueries,
} from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { FrameBrowser } from "@effective-analytics/workbench-ui/workspace-frame";
import { Effect, Layer, type Scope } from "effect";
import {
  HttpClient,
  type HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { Workbench } from "../src/app/component";
import { AppRoute } from "../src/app/route";
import { apiLayer } from "./app-fixture";
import { enrichedTrip, tripPreviewResponse } from "./trip-fixture";

const preferences = {
  sidebar: true,
  mobile: false,
  themePreference: "System" as const,
};
const mountWorkbench = HtmlPlay.make(
  Workbench,
  Effect.map(Router.props(AppRoute), (props) => ({ ...props, ...preferences })),
);

function defaultResponse(pathname: string): Response {
  switch (pathname) {
    case "/api/metadata":
      return Response.json({
        from: "2016-01-03",
        to: "2016-02-25",
        trips: 21932,
      });
    case "/api/me":
      return Response.json({ name: "Tester", email: null });
    case "/api/trips":
      return Response.json(tripPreviewResponse([enrichedTrip]).json);
    case "/api/trip-details":
      return Response.json(enrichedTrip);
    case "/api/trip-comment-counts":
      return Response.json({});
    case "/api/trip-comments":
    case "/api/saved-filters":
      return Response.json({ rows: [], nextCursor: null });
    default:
      throw new Error("Unhandled fixture request " + pathname);
  }
}

export function runPlay<E>(
  url: string,
  steps: (
    page: Effect.Success<typeof mountWorkbench>,
  ) => Effect.fn.Return<void, E, Router.Router | Scope.Scope>,
  respond?: (
    url: URL,
    request: HttpClientRequest.HttpClientRequest,
  ) => Response | Effect.Effect<Response> | undefined,
) {
  const httpClient = HttpClient.make((request, url) =>
    Effect.suspend(() => {
      const response = respond?.(url, request) ?? defaultResponse(url.pathname);
      return Effect.isEffect(response) ? response : Effect.succeed(response);
    }).pipe(
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
    ),
  );
  return Effect.gen(function* () {
    yield* steps(yield* mountWorkbench);
  }).pipe(
    Effect.scoped,
    Effect.provide([
      TestHost.layer(),
      TestGlobalEvents.layer,
      TestMediaQueries.layer,
      Router.memory({ routes: AppRoute, url }),
      apiLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, httpClient)),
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
