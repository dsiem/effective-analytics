import { Effect, Layer } from "effect";
import { HttpMiddleware, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  collaborationResponse,
  savedFilterHandlers,
} from "@effective-analytics/workbench-core/collaboration-http";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { AnalysisRuns } from "./analysis-runs.js";
import {
  ApiNoStoreLive,
  ApiWritePolicyLive,
  RequestValidationErrorsLive,
  withApiErrors,
} from "./api-boundary.js";
import { CurrentViewer } from "./current-user.js";
import { GenieRoutes } from "./genie/routes.js";
import { SavedFilters } from "./saved-filters.js";
import { Analytics } from "./taxi/analytics.js";
import { TripComments } from "./trip-comments.js";
import { WebRoutes } from "./web-routes.js";

const ViewerRoutes = HttpApiBuilder.group(AppApi, "viewer", (handlers) =>
  Effect.gen(function* () {
    const currentUser = yield* CurrentViewer;
    return handlers.handle("current", ({ request }) =>
      currentUser.profile(request.headers),
    );
  }),
);

const compressPage = HttpMiddleware.compression({ algorithms: ["gzip"] });
const serveTripPage = Effect.map((body: Uint8Array) =>
  HttpServerResponse.uint8Array(body, { contentType: "application/json" }),
);

const AnalyticsRoutes = HttpApiBuilder.group(AppApi, "analytics", (handlers) =>
  Effect.gen(function* () {
    const analytics = yield* Analytics;
    return handlers.handleAll({
      metadata: () => withApiErrors(analytics.metadata),
      overview: ({ query }) => withApiErrors(analytics.overview(query)),
      trips: ({ query }) =>
        withApiErrors(analytics.trips(query)).pipe(serveTripPage, compressPage),
      tripPage: ({ params }) =>
        withApiErrors(analytics.tripPage(params.cursor)).pipe(
          serveTripPage,
          compressPage,
        ),
      tripDetails: ({ query }) =>
        withApiErrors(analytics.tripDetails(query.tripId)),
      patterns: ({ query }) => withApiErrors(analytics.patterns(query)),
      hotspots: ({ query }) => withApiErrors(analytics.hotspots(query)),
    });
  }),
);

const AnalysisRunRoutes = HttpApiBuilder.group(
  AppApi,
  "analysisRuns",
  (handlers) =>
    Effect.gen(function* () {
      const runs = yield* AnalysisRuns;
      const currentUser = yield* CurrentViewer;
      return handlers.handleAll({
        submit: ({ payload, request }) =>
          withApiErrors(
            currentUser
              .profile(request.headers)
              .pipe(
                Effect.flatMap((user) =>
                  runs.submit(payload, user?.name ?? null),
                ),
              ),
          ),
        list: () => withApiErrors(runs.list),
        get: ({ params }) => withApiErrors(runs.get(params.id)),
        result: ({ params }) => withApiErrors(runs.result(params.id)),
      });
    }),
);

const SavedFilterRoutes = HttpApiBuilder.group(
  AppApi,
  "savedFilters",
  (handlers) =>
    Effect.gen(function* () {
      const savedFilters = yield* SavedFilters;
      const currentUser = yield* CurrentViewer;
      return handlers.handleAll(
        savedFilterHandlers(savedFilters, currentUser.savedFilterViewer),
      );
    }),
);

const TripCommentRoutes = HttpApiBuilder.group(
  AppApi,
  "tripComments",
  (handlers) =>
    Effect.gen(function* () {
      const comments = yield* TripComments;
      const currentUser = yield* CurrentViewer;
      return handlers.handleAll({
        list: ({ query }) => collaborationResponse(comments.list(query)),
        counts: ({ query }) => collaborationResponse(comments.counts(query)),
        add: ({ payload, request }) =>
          collaborationResponse(
            currentUser
              .profile(request.headers)
              .pipe(Effect.flatMap((author) => comments.add(payload, author))),
          ),
      });
    }),
);

const ApiRoutes = Layer.mergeAll(
  ViewerRoutes,
  AnalyticsRoutes,
  AnalysisRunRoutes,
  GenieRoutes,
  SavedFilterRoutes,
  TripCommentRoutes,
).pipe(
  Layer.provide([
    ApiNoStoreLive,
    ApiWritePolicyLive,
    RequestValidationErrorsLive,
    CurrentViewer.layer,
  ]),
);

export const Routes = Layer.merge(
  HttpApiBuilder.layer(AppApi).pipe(Layer.provide(ApiRoutes)),
  WebRoutes,
);
