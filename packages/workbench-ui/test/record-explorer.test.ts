import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Schema } from "effect";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { createRecordExplorer } from "../src/record-explorer.js";

const Repair = Schema.Struct({ ticket: Schema.String, revision: Schema.Int });
const a = { ticket: "A17", revision: 1 },
  b = { ticket: "B10", revision: 1 };
const options = {
  name: "Repair",
  row: Repair,
  detail: Repair,
  sorts: ["urgent", "oldest"] as const,
  key: (row: typeof Repair.Type) => row.ticket,
  caption: "Repairs",
  columns: [
    { header: "Ticket", cell: (row: typeof Repair.Type) => row.ticket },
  ],
  load: () => Effect.succeed([a, b]),
  inspect: (row: typeof Repair.Type) => Effect.succeed(row),
};
const comment = HtmlLocator.label("Add a comment");
const list = () => Effect.succeed({ rows: [], nextCursor: null });

test("inspecting another record interrupts the previous read and preserves per-record drafts", async () => {
  const gate = Deferred.makeUnsafe<typeof a>();
  let aborted = false;
  const explorer = createRecordExplorer({
    ...options,
    inspect: (row) =>
      row.ticket === a.ticket
        ? Deferred.await(gate).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                aborted = true;
              }),
            ),
          )
        : Effect.succeed(row),
    inspector: (h, detail) => [h.output(detail.ticket)],
    comments: { list, post: () => Effect.die("unexpected") },
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(explorer, {});
      yield* play.click("Inspect A17");
      yield* play.type(comment, "Adjust valve");
      yield* play.click("Inspect B10");
      yield* play.expect(comment).toHaveValue("");
      assert.equal(aborted, true);
      yield* play.expect(Locator.tag("output")).toHaveText("B10");
      yield* play.click("Close details");
      yield* play.change(HtmlLocator.label("Sort records"), "oldest");
      yield* play.click("Inspect A17");
      yield* play.expect(comment).toHaveValue("Adjust valve");
      yield* Deferred.succeed(gate, a);
      yield* play.expect(Locator.tag("output")).toHaveText("A17");
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("retrying a comment after reopening a refreshed record uses the original id, body and snapshot", async () => {
  const attempts: { row: typeof a; id: string; body: string }[] = [];
  let revision = 1;
  const explorer = createRecordExplorer({
    ...options,
    load: () => Effect.succeed([{ ...a, revision }]),
    inspector: () => [],
    comments: {
      list,
      post: (row, id, body) =>
        Effect.suspend(() => {
          attempts.push({ row, id, body });
          return attempts.length === 1
            ? Effect.fail("Response lost")
            : Effect.succeed({
                id,
                body,
                author: null,
                created_at: "2026-11-28T10:00:00Z",
              });
        }),
    },
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(explorer, {});
      yield* play.click("Inspect A17");
      yield* play.type(comment, "Investigate pump");
      yield* play.click("Post comment");
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Response lost");
      yield* play.click("Close details");
      revision = 2;
      yield* play.change(HtmlLocator.label("Sort records"), "oldest");
      yield* play.click("Inspect A17");
      yield* play.click("Post comment");
      assert.equal(attempts.length, 2);
      assert.deepEqual(attempts[0], attempts[1]);
      assert.deepEqual(attempts[0]?.row, a);
      yield* play.expect(comment).toHaveValue("");
      yield* play.expect(Locator.text("Investigate pump")).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("a confirmed comment survives a late read and is shown only on its record", async () => {
  const firstPage = Deferred.makeUnsafe<void>();
  const explorer = createRecordExplorer({
    ...options,
    inspector: () => [],
    comments: {
      list: (row) =>
        row.ticket === a.ticket
          ? Deferred.await(firstPage).pipe(
              Effect.as({ rows: [], nextCursor: null }),
            )
          : list(),
      post: (_row, id, body) =>
        Effect.succeed({
          id,
          body,
          author: null,
          created_at: "2026-11-28T10:00:00Z",
        }),
    },
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(explorer, {});
      yield* play.click("Inspect A17");
      yield* play.type(comment, "Replaced the valve");
      yield* play.click("Post comment");
      const saved = Locator.text("Replaced the valve");
      yield* play.expect(saved).toExist();
      yield* Deferred.succeed(firstPage, undefined);
      yield* play.expect(Locator.text("Loading comments…")).toBeAbsent();
      yield* play.expect(saved).toExist();
      yield* play.click("Inspect B10");
      yield* play.expect(saved).toBeAbsent();
      yield* play.click("Inspect A17");
      yield* play.expect(saved).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("arbitrary rows remain accessible and a fixed-height grid renders the measured window", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ticket: String(i),
    revision: 1,
  }));
  for (const sizing of [{}, { fixedRowHeight: 48 }]) {
    const explorer = createRecordExplorer({
      ...options,
      ...sizing,
      load: () => Effect.succeed(rows),
      inspector: () => [],
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(explorer, {});
        const inspect = (id: number) =>
          HtmlLocator.role("button", { name: "Inspect " + id });
        yield* play.expect(inspect(0)).toExist();
        if (sizing.fixedRowHeight === undefined) {
          yield* play.expect(inspect(99)).toExist();
          return;
        }
        yield* play.expect(inspect(99)).toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("table", { name: "Repairs" }))
          .toHaveAttribute("aria-rowcount", "101");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  }
});
