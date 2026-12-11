import assert from "node:assert/strict";
import { test } from "node:test";
import { TestHost } from "effect/ui/testing";
import { Component } from "effect/ui";
import { Html, BrowserHost } from "effect/ui/html";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import {
  Conversation,
  conversationCommands,
} from "../src/features/genie/conversation";
import { Deferred, Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { OverviewPage } from "../src/features/overview/page";
import { ApiClient } from "../src/lib/api-client";

const ContextPreview = Html.component({
  name: "ContextPreview",
  model: Schema.Null,
  message: Schema.Never,
  reads: { conversation: Conversation },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => h.output.children(h.reads.conversation.context.data ?? ""),
});
const Overview = Html.component({
  name: "OverviewFixture",
  props: Filters,
  model: Schema.Null,
  message: Schema.Never,
})
  .make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      Conversation(h, {
        props: {
          mobile: false,
          filters: h.props,
          fallback: { page: "overview", title: "Trip overview" },
        },
        view: () =>
          h.main.children(
            OverviewPage(h, { props: { filters: h.props, mobile: false } }),
            ContextPreview(h, {}),
          ),
      }),
  })
  .pipe(Component.provide(conversationCommands));

test("switching overview filters drops the old response and reports only the displayed data to Genie", () =>
  Effect.gen(function* () {
    const first = yield* Deferred.make<void>();
    const second = yield* Deferred.make<void>();
    const calls: string[] = [];
    const api = yield* HttpApiClient.makeWith(AppApi, {
      baseUrl: "http://fixture.test",
      httpClient: HttpClient.make((request, url) => {
        const zip = url.searchParams.get("zip") ?? "";
        calls.push(zip);
        return Deferred.await(zip === "10001" ? first : second).pipe(
          Effect.as(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                summary: {
                  trips: zip === "10001" ? 17 : 42,
                  revenue: 100,
                  avg_fare: 10,
                  avg_distance: 1,
                  avg_duration: 5,
                },
                daily: [],
                hourly: [],
                zones: [],
                queriedAt: "2026-01-01T00:00:00Z",
              }),
            ),
          ),
        );
      }),
    });
    const root = yield* TestHost.mount(Overview, { zip: "10001" }).pipe(
      Effect.provideService(Html.Host, BrowserHost.htmlHost),
      Effect.provideService(ApiClient, api),
    );
    yield* TestHost.settle;
    root.setProps({ zip: "10002" });
    yield* TestHost.settle;
    assert.deepEqual(calls, ["10001", "10002"]);
    yield* Deferred.succeed(first, undefined);
    yield* TestHost.settle;
    assert.match(root.text(), /Loading/);
    yield* Deferred.succeed(second, undefined);
    yield* TestHost.settle;
    assert.match(root.text(), /42/);
    assert.match(root.text(), /"summary":\{"trips":42/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
