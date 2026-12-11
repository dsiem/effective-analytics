import { test } from "node:test";
import assert from "node:assert/strict";
import { Deferred, Effect, Schema } from "effect";
import { HttpClientRequest } from "effect/http";
import { SavedViewInput } from "@effective-analytics/taxi-contracts/saved-views";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { runPlay } from "./app-play";
const save = HtmlLocator.role("button", { name: "Save view" });
const zip = HtmlLocator.label("Pickup ZIP code");
test("restoring the applied ZIP by typing makes the view saveable again", () => {
  const url = "/trips?zip=10001";
  return runPlay(url, function* (p) {
    yield* p.type(zip, "10002");
    yield* p.expect(Locator.text("Unapplied changes")).toExist();
    yield* p.expect(save).toBeDisabled(true);
    yield* p.type(zip, "10001");
    yield* p.expect(Locator.text("Unapplied changes")).toBeAbsent();
    yield* p.expect(save).toBeDisabled(false);
  });
});
for (const [query, dates] of [
  ["", "All dates"],
  ["?from=2016-01-10", "From Jan 10, 2016"],
  ["?to=2016-01-20", "Through Jan 20, 2016"],
] as const) {
  test(`saved-view editor summarizes its scope (${dates})`, () => {
    const url = "/trips" + query;
    return runPlay(url, function* (p) {
      yield* p.click(save);
      const editor = HtmlLocator.role("dialog", {
        name: "What would you call this view?",
      });
      yield* p.expect(Locator.inside(editor, Locator.text(dates))).toExist();
      yield* p
        .expect(Locator.inside(editor, Locator.text("All pickup areas")))
        .toExist();
    });
  });
}

test("saving locks the editor, then a failed write can be revised and retried", () => {
  const pending = Deferred.makeUnsafe<Response>();
  const submissions: SavedViewInput[] = [];
  return runPlay(
    "/trips",
    function* (page) {
      yield* page.click(save);
      const dialog = HtmlLocator.role("dialog", {
        name: "What would you call this view?",
      });
      const title = HtmlLocator.label("View name");
      const finding = HtmlLocator.label("Finding (optional)");
      const submit = Locator.inside(dialog, save);
      yield* page.expect(title).toHaveValue("");
      yield* page.expect(submit).toBeDisabled(true);
      yield* page.type(title, "My view");
      yield* page.click(submit);
      yield* page
        .expect(HtmlLocator.role("button", { name: "Saving…" }))
        .toBeDisabled(true);
      yield* page
        .expect(
          Locator.inside(
            dialog,
            HtmlLocator.role("button", { name: "Cancel" }),
          ),
        )
        .toBeDisabled(true);
      yield* page
        .expect(Locator.and(title, Locator.attr("readonly")))
        .toExist();
      yield* page
        .expect(Locator.and(finding, Locator.attr("readonly")))
        .toExist();
      yield* page
        .expect(HtmlLocator.role("radio", { name: "Shared" }))
        .toBeDisabled(true);
      assert.equal(submissions.length, 1);
      assert.equal(submissions[0]?.title, "My view");
      yield* Deferred.succeed(
        pending,
        Response.json(
          { error: { code: "lakebase_unavailable", message: "Try again" } },
          { status: 503 },
        ),
      );
      yield* page
        .expect(Locator.inside(dialog, HtmlLocator.role("alert")))
        .toHaveText("Try again");
      yield* page.type(finding, "Revised finding");
      yield* page.click(submit);
      yield* page.expect(dialog).toBeAbsent();
      assert.equal(submissions.length, 2);
      assert.equal(submissions[1]?.body, "Revised finding");
      yield* page.click(save);
      yield* page.click(
        Locator.inside(dialog, HtmlLocator.role("button", { name: "Cancel" })),
      );
      yield* page.expect(dialog).toBeAbsent();
    },
    (url, request) => {
      if (url.pathname !== "/api/saved-views" || request.method !== "PUT")
        return undefined;
      return Effect.gen(function* () {
        const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie);
        const body = yield* Effect.promise(() => web.json());
        const input = Schema.decodeUnknownSync(SavedViewInput)(body);
        submissions.push(input);
        if (submissions.length === 1) return yield* Deferred.await(pending);
        return Response.json({
          ...input,
          version: 1,
          pinned: false,
          author: null,
          is_owner: true,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        });
      });
    },
  );
});
