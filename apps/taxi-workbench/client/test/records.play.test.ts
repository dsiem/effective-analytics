import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { playWorkbench, runPlay } from "./app-play";
import {
  fixtureContinuation,
  fixtureCursor,
  trip,
  tripPreviewResponse,
} from "./trip-fixture";

test("Records rejects external and repeated continuation cursors before following them", () => {
  const requests: string[] = [];
  let cursor = "https://other.example/api/trips/pages/invalid";
  return runPlay(
    "/trips",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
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
    }),
    (url) => {
      if (!url.pathname.startsWith("/api/trips")) return undefined;
      requests.push(url.pathname);
      const row =
        url.pathname === "/api/trips" ? trip : { ...trip, trip_id: "second" };
      return Response.json(tripPreviewResponse([row], false, cursor).json);
    },
  );
});
