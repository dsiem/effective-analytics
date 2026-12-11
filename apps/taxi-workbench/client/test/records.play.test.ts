import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Schema } from "effect";
import { HttpClientRequest } from "effect/http";
import { TripCommentInput } from "@effective-analytics/taxi-contracts/trip-comments";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { runPlay } from "./app-play";
import {
  fixtureContinuation,
  fixtureCursor,
  trip,
  tripPreviewResponse,
  enrichedTrip,
} from "./trip-fixture";

test("Records rejects external and repeated continuation cursors before following them", () => {
  const requests: string[] = [];
  let cursor = "https://other.example/api/trips/pages/invalid";
  return runPlay(
    "/trips",
    function* (page) {
      yield* page
        .expect(Locator.text("Unable to complete the request"))
        .toExist();
      assert.deepEqual(requests, ["/api/trips"]);
      cursor = fixtureCursor;
      yield* page.click(HtmlLocator.role("button", { name: "Try again" }));
      yield* page.expect(Locator.text("repeated a trip page")).toExist();
      assert.deepEqual(requests, [
        "/api/trips",
        "/api/trips",
        fixtureContinuation,
      ]);
    },
    (url) => {
      if (!url.pathname.startsWith("/api/trips")) return undefined;
      requests.push(url.pathname);
      const row =
        url.pathname === "/api/trips" ? trip : { ...trip, trip_id: "second" };
      return Response.json(tripPreviewResponse([row], false, cursor).json);
    },
  );
});

const tripButton = HtmlLocator.role("button", {
  name: /^Details and comments for trip/,
});
const comment = HtmlLocator.label("Add a comment");
const post = HtmlLocator.role("button", { name: "Post comment" });

test("Records completes an empty trip page", () =>
  runPlay(
    "/trips",
    function* (page) {
      yield* page
        .expect(
          Locator.text(
            "No pickups here. Try another ZIP code or a wider date range.",
          ),
        )
        .toExist();
    },
    (url) =>
      url.pathname === "/api/trips"
        ? Response.json({ rows: [], nextCursor: null, hasMoreMatches: false })
        : undefined,
  ));

const readComment = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.gen(function* () {
    const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie);
    const body = yield* Effect.promise(() => web.json());
    return Schema.decodeUnknownSync(TripCommentInput)(body);
  });

test("lost comment responses replay the attempted payload until the draft is edited", () => {
  const submissions: TripCommentInput[] = [];
  let details = 0;
  return runPlay(
    "/trips",
    function* (page) {
      yield* page.click(tripButton);
      yield* page.expect(Locator.text("Fare breakdown")).toExist();
      yield* page.type(comment, "First finding");
      yield* page.click(post);
      yield* page.expect(HtmlLocator.role("alert")).toExist();
      yield* page.click(HtmlLocator.role("button", { name: "Close" }));
      yield* page.click(tripButton);
      yield* page.expect(Locator.text("$14.00")).toExist();
      assert.equal(details, 2);
      yield* page.click(post);
      yield* page.expect(HtmlLocator.role("alert")).toExist();
      assert.equal(submissions.length, 2);
      const [first, retry] = submissions;
      assert.ok(first);
      assert.equal(first.trip.fare, enrichedTrip.fare);
      assert.deepEqual(first.trip.details, enrichedTrip.details);
      assert.deepEqual(retry, first);
      yield* page.type(comment, "Edited finding");
      yield* page.click(post);
      yield* page.expect(HtmlLocator.role("alert")).toExist();
      assert.equal(submissions.length, 3);
      const edited = submissions[2];
      assert.ok(edited);
      assert.notEqual(edited.id, first.id);
      assert.equal(edited.body, "Edited finding");
      assert.equal(edited.trip.fare, 14);
      assert.deepEqual(edited.trip.details, enrichedTrip.details);
    },
    (url, request) => {
      if (url.pathname === "/api/trip-details") {
        details++;
        return Response.json({
          ...enrichedTrip,
          fare: details === 1 ? enrichedTrip.fare : 14,
        });
      }
      if (url.pathname !== "/api/trip-comments" || request.method !== "POST")
        return undefined;
      return Effect.gen(function* () {
        submissions.push(yield* readComment(request));
        return Response.json(
          { error: { code: "workspace_timeout", message: "Response lost" } },
          { status: 504 },
        );
      });
    },
  );
});

test("a post completion keeps a newer draft available as a new submission", () => {
  const submissions: TripCommentInput[] = [];
  const pending = Deferred.makeUnsafe<Response>();
  return runPlay(
    "/trips",
    function* (page) {
      yield* page.click(tripButton);
      yield* page.type(comment, "First finding");
      yield* page.click(post);
      yield* page
        .expect(HtmlLocator.role("button", { name: "Posting…" }))
        .toExist();
      yield* page.type(comment, "Next finding, typed while posting");
      const first = submissions[0];
      assert.ok(first);
      yield* Deferred.succeed(
        pending,
        Response.json({
          ...first,
          author: null,
          created_at: "2026-11-14T10:00:00Z",
        }),
      );
      yield* page.expect(post).toBeDisabled(false);
      yield* page
        .expect(comment)
        .toHaveValue("Next finding, typed while posting");
      yield* page.click(post);
      yield* page.expect(Locator.text("Comment posted")).toExist();
      assert.equal(submissions.length, 2);
      const next = submissions[1];
      assert.ok(next);
      assert.equal(next.body, "Next finding, typed while posting");
      assert.notEqual(next.id, first.id);
    },
    (url, request) => {
      if (url.pathname !== "/api/trip-comments" || request.method !== "POST")
        return undefined;
      return Effect.gen(function* () {
        const input = yield* readComment(request);
        submissions.push(input);
        return submissions.length === 1
          ? yield* Deferred.await(pending)
          : Response.json({
              ...input,
              author: null,
              created_at: "2026-11-14T10:00:00Z",
            });
      });
    },
  );
});
