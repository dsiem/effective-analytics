import { test } from "node:test";
import { Effect } from "effect";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { playWorkbench, runPlay } from "./app-play";
import { enrichedTrip, tripSummaryFor } from "./trip-fixture";

function unavailable(message: string) {
  return Response.json(
    { error: { code: "workspace_timeout", message } },
    { status: 504 },
  );
}

function commentsUnavailable(message: string) {
  return Response.json(
    { error: { code: "lakebase_unavailable", message } },
    { status: 503 },
  );
}

function denied(message: string) {
  return Response.json(
    { error: { code: "permission_denied", message } },
    { status: 403 },
  );
}

test("a run read keeps its ordinary fallback and replaces it after denial", () => {
  const run = {
    id: 123,
    state: "unknown",
    startedAt: null,
    endedAt: null,
    input: null,
    reason: null,
  };
  const responses = [
    Response.json({ ...run, requestedBy: "First fixture" }),
    unavailable("First read timed out"),
    denied("Run access denied"),
    unavailable("Retry timed out"),
    Response.json({ ...run, requestedBy: "Fresh fixture" }),
  ];
  return runPlay(
    "/analysis?run=123",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      const original = Locator.text("Started by First fixture");
      const check = HtmlLocator.role("button", { name: "Check status" });
      const alert = HtmlLocator.role("alert");
      yield* page.expect(original).toExist();
      yield* page.click(check);
      yield* page.expect(alert).toHaveText("First read timed out");
      yield* page.expect(original).toExist();

      yield* page.click(check);
      yield* page.expect(alert).toHaveText("Run access denied");
      yield* page.expect(original).toBeAbsent();
      yield* page.click(check);
      yield* page.expect(alert).toHaveText("Retry timed out");
      yield* page.expect(original).toBeAbsent();

      yield* page.click(check);
      yield* page.expect(Locator.text("Started by Fresh fixture")).toExist();
      yield* page.expect(original).toBeAbsent();
    }),
    (url) =>
      url.pathname === "/api/analysis-runs/123" ? responses.shift() : undefined,
  );
});

test("trip enrichment survives a timeout only while the last detail read allowed access", () => {
  const timeout = () =>
    Response.json(
      { error: { code: "warehouse_timeout", message: "Detail timed out" } },
      { status: 504 },
    );
  const responses = [
    Response.json(enrichedTrip),
    timeout(),
    denied("Trip detail access denied"),
    timeout(),
    Response.json({ ...enrichedTrip, pickup_zip: "10002" }),
  ];
  return runPlay(
    "/trips",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      const open = HtmlLocator.role("button", {
        name: /^Details and comments for trip/,
      });
      const retry = HtmlLocator.role("button", {
        name: "Retry loading trip details",
      });
      const alert = HtmlLocator.role("alert");
      const breakdown = Locator.text("Fare breakdown");
      yield* page.click(open);
      yield* page.expect(breakdown).toExist();
      yield* page.click(HtmlLocator.role("button", { name: "Close" }));
      yield* page.click(open);
      yield* page.expect(alert).toHaveText("Detail timed out");
      yield* page.expect(breakdown).toExist();

      yield* page.click(retry);
      yield* page.expect(alert).toHaveText("Trip detail access denied");
      yield* page.expect(breakdown).toBeAbsent();
      yield* page.click(retry);
      yield* page.expect(alert).toHaveText("Detail timed out");
      yield* page.expect(breakdown).toBeAbsent();
      yield* page.expect(Locator.text("10001 → 10019")).toExist();

      yield* page.click(retry);
      yield* page.expect(Locator.text("10002 → 10019")).toExist();
      yield* page.expect(breakdown).toExist();
    }),
    (url) =>
      url.pathname === "/api/trip-details" ? responses.shift() : undefined,
  );
});

test("a denied comments page keeps the thread hidden through a failed refresh", () => {
  const original = {
    id: "00000000-0000-4000-8000-000000000001",
    trip: tripSummaryFor(enrichedTrip),
    body: "First fixture note",
    author: null,
    created_at: "2026-11-14T10:00:00.000000Z",
  };
  const fresh = {
    ...original,
    id: "00000000-0000-4000-8000-000000000002",
    body: "Fresh fixture note",
  };
  const posted = {
    ...original,
    id: "00000000-0000-4000-8000-000000000003",
    body: "Newly posted fixture note",
  };
  const firstPages = [
    Response.json({
      rows: [original],
      nextCursor: { id: original.id, createdAt: original.created_at },
    }),
    commentsUnavailable("Refresh timed out"),
    Response.json({ rows: [fresh], nextCursor: null }),
  ];
  const olderPages = [
    commentsUnavailable("Older page timed out"),
    denied("Comment access denied"),
  ];
  return runPlay(
    "/trips",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      const cached = Locator.text(original.body);
      const alert = HtmlLocator.role("alert");
      const retry = HtmlLocator.role("button", { name: "Try again" });
      yield* page.click(
        HtmlLocator.role("button", { name: /^Details and comments for trip/ }),
      );
      yield* page.expect(cached).toExist();
      const newNote = Locator.text(posted.body);
      yield* page.type(HtmlLocator.label("Add a comment"), posted.body);
      yield* page.click("Post comment");
      yield* page.expect(newNote).toExist();
      yield* page.click(
        HtmlLocator.role("button", { name: "Load older comments" }),
      );
      yield* page.expect(alert).toHaveText("Older page timed out");
      yield* page.expect(cached).toExist();
      yield* page.expect(newNote).toExist();

      yield* page.click(
        HtmlLocator.role("button", { name: "Retry loading comments" }),
      );
      yield* page.expect(alert).toHaveText("Comment access denied");
      yield* page.expect(cached).toBeAbsent();
      yield* page.expect(newNote).toBeAbsent();
      yield* page.click(retry);
      yield* page.expect(alert).toHaveText("Refresh timed out");
      yield* page.expect(cached).toBeAbsent();
      yield* page.expect(newNote).toBeAbsent();

      yield* page.click(retry);
      yield* page.expect(Locator.text(fresh.body)).toExist();
      yield* page.expect(cached).toBeAbsent();
      yield* page.expect(newNote).toBeAbsent();
    }),
    (url, method) => {
      if (url.pathname !== "/api/trip-comments") return undefined;
      if (method === "POST") return Response.json(posted);
      return (url.searchParams.has("cursor") ? olderPages : firstPages).shift();
    },
  );
});
