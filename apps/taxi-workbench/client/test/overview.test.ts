import assert from "node:assert/strict";
import { test } from "node:test";
import { Locator, TestHost } from "effect/ui/testing";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay, TestHtmlHost } from "effect/ui/html/testing";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import {
  Conversation,
  conversationCommands,
} from "../src/features/genie/conversation";
import { Deferred, Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { OverviewPage } from "../src/features/overview/page";
import { apiLayer } from "./app-fixture";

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
    const httpClient = HttpClient.make((request, url) => {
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
    });
    const page = yield* HtmlPlay.make(Overview, { zip: "10001" }).pipe(
      Effect.provide(apiLayer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );
    page.root.setProps({ zip: "10002" });
    yield* TestHost.settle;
    assert.deepEqual(calls, ["10001", "10002"]);
    yield* Deferred.succeed(first, undefined);
    yield* page.expect(Locator.text("Trips by pickup date")).toExist();
    yield* page.expect(Locator.tag("output")).toHaveText("");
    yield* Deferred.succeed(second, undefined);
    yield* page.expect(Locator.text("42")).toExist();
    yield* page
      .expect(Locator.tag("output"))
      .toHaveText(/"summary":\{"trips":42/);
  }).pipe(
    Effect.scoped,
    Effect.provide([TestHost.layer(), TestHtmlHost.layer()]),
    Effect.runPromise,
  ));
