import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Deferred, Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import * as RecordExplorer from "../src/record-explorer.js";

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

test("standalone threads sharing a layer post to their own backend", async () => {
  class Notes extends Context.Service<Notes, (body: string) => void>()(
    "test/Notes",
  ) {}
  const posted: string[] = [];
  const thread = <const Name extends string>(name: Name) =>
    RecordExplorer.commentThread({
      name,
      row: Repair,
      error: Schema.String,
      key: options.key,
      note: Schema.Struct({ id: Schema.String }),
      cursor: Schema.String,
      list,
      post: (_row, id, body) =>
        Notes.useSync((save) => {
          save(body);
          return { id };
        }),
    });
  const orders = thread("Orders"),
    inventory = thread("Inventory");
  const backend = (name: string) =>
    Layer.succeed(Notes, (body) => {
      posted.push(name + ": " + body);
    });
  const services = Layer.merge(
    orders.editor.layer.pipe(Layer.provide(backend("Orders"))),
    inventory.editor.layer.pipe(Layer.provide(backend("Inventory"))),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      for (const [workflow, body] of [
        [orders.editor, "check order"],
        [inventory.editor, "count stock"],
      ] as const) {
        const edited = workflow.update(
          workflow.init(),
          workflow.Message.Edit({ rowId: options.key(a), body }),
        );
        const post = workflow.update(
          edited.model,
          workflow.Message.Post({ row: a }),
        ).commands?.[0];
        assert.ok(post?._tag === "Effect");
        yield* post.effect;
      }
    }).pipe(Effect.provide(services)),
  );
  assert.deepEqual(posted, ["Orders: check order", "Inventory: count stock"]);
});

test("two record lists in one component can load their first batch together", async () => {
  const list = (name: string) =>
    RecordExplorer.recordList({
      name,
      row: Schema.String,
      query: Schema.String,
      error: Schema.String,
      load: () => Effect.succeed([name]),
    });
  const orders = list("Orders"),
    inventory = list("Inventory");
  const Page = Html.component({
    name: "Workspace",
    model: Schema.Array(Schema.String),
    message: UiSchema.TaggedEnum(orders.messageFields),
  }).make({
    init: () => [],
    subscriptions: () =>
      [orders, inventory].flatMap((source) =>
        source.subscriptions(source.load(source.init(), "newest")),
      ),
    update: ($, message) =>
      message._tag === "RecordBatch" ? [...$.model, ...message.rows] : $.model,
    view: (h, rows) => h.main.children(rows.map((row) => h.p(row))),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, {});
      yield* play.expect(Locator.text("Orders")).toExist();
      yield* play.expect(Locator.text("Inventory")).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("distinct explorers render as siblings without caller-supplied keys", async () => {
  const explorer = (name: string) =>
    RecordExplorer.make({
      ...options,
      name,
      caption: name,
      inspectLabel: (row) => name + " " + row.ticket,
      inspect: () => Effect.succeed({ ...a, ticket: name + " detail" }),
      inspector: (h, detail) => [h.output(detail.ticket)],
    });
  const orders = explorer("Orders"),
    inventory = explorer("Inventory");
  const Page = Html.component({
    name: "Workspace",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => h.main.children(orders(h, {}), inventory(h, {})),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Page, {});
      yield* play.click("Orders A17");
      yield* play.click("Inventory A17");
      yield* play.expect(Locator.text("Orders detail")).toExist();
      yield* play.expect(Locator.text("Inventory detail")).toExist();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("detail-only explorer retries without a comment source", async () => {
  let attempts = 0;
  const explorer = RecordExplorer.make({
    ...options,
    inspect: (row) =>
      Effect.suspend(() =>
        ++attempts === 1
          ? Effect.fail("Detail unavailable")
          : Effect.succeed(row),
      ),
    inspector: (h, detail) => [h.output(detail.ticket)],
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(explorer, {});
      const model = play.root.model();
      assert.ok(model);
      assert.equal(Object.hasOwn(model, "editor"), false);
      assert.equal(
        Schema.is(explorer.message)({ _tag: "Edit", rowId: "A17", body: "x" }),
        false,
      );
      assert.equal(
        Schema.is(explorer.message)({ _tag: "Post", row: a }),
        false,
      );
      assert.deepEqual(Object.keys(explorer.definition.queries ?? {}), [
        "detail",
      ]);
      yield* play.click("Inspect A17");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Detail unavailable");
      yield* play.expect(comment).toBeAbsent();
      yield* play.expect(Locator.text("Comments")).toBeAbsent();
      yield* play.click("Retry loading details");
      yield* play.expect(Locator.tag("output")).toHaveText("A17");
      assert.equal(attempts, 2);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("inspecting another record interrupts the previous read and preserves per-record drafts", async () => {
  const gate = Deferred.makeUnsafe<typeof a>();
  let aborted = false;
  const explorer = RecordExplorer.makeWithComments({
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
      yield* play.click(HtmlLocator.label("Sort records"));
      yield* play.click(Locator.text("oldest"));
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
  const explorer = RecordExplorer.makeWithComments({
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
      yield* play.click(HtmlLocator.label("Sort records"));
      yield* play.click(Locator.text("oldest"));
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

test("a confirmed comment survives an older read until a fresh first page succeeds", async () => {
  const firstPage = Deferred.makeUnsafe<void>();
  const older = {
    id: "older",
    body: "A note from the next page",
    author: null,
    created_at: "2026-11-27T10:00:00Z",
  };
  let readCount = 0;
  const explorer = RecordExplorer.makeWithComments({
    ...options,
    inspector: () => [],
    comments: {
      list: (row, cursor) => {
        if (row.ticket !== a.ticket) return list();
        if (cursor !== null)
          return Effect.succeed({ rows: [older], nextCursor: null });
        return Effect.suspend<
          { rows: readonly never[]; nextCursor: string | null },
          string,
          never
        >(() => {
          switch (++readCount) {
            case 1:
              return Deferred.await(firstPage).pipe(
                Effect.as({ rows: [], nextCursor: "older" }),
              );
            case 2:
              return Effect.fail("The thread is temporarily unavailable");
            default:
              return list();
          }
        });
      },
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
      yield* play.click("Load older comments");
      yield* play.expect(Locator.text(older.body)).toExist();
      yield* play.expect(saved).toExist();

      yield* play.click("Inspect B10");
      yield* play.expect(saved).toBeAbsent();
      yield* play.click("Inspect A17");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("The thread is temporarily unavailable");
      yield* play.expect(saved).toExist();
      yield* play.click("Retry loading comments");
      yield* play.expect(Locator.text("No comments yet.")).toExist();
      yield* play.expect(saved).toBeAbsent();
      yield* play.expect(Locator.text(older.body)).toBeAbsent();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("arbitrary rows remain accessible and a fixed-height grid renders the measured window", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ticket: String(i),
    revision: 1,
  }));
  for (const sizing of [{}, { fixedRowHeight: 48 }]) {
    const explorer = RecordExplorer.make({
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

test("a typed access denial from an injected source hides cached comments through failed refreshes", async () => {
  class Repairs extends Context.Service<Repairs, readonly (typeof a)[]>()(
    "test/Repairs",
  ) {}
  class RepairDetails extends Context.Service<RepairDetails, typeof a>()(
    "test/RepairDetails",
  ) {}
  const cached = {
    id: "cached",
    body: "Cached note",
    author: null,
    created_at: "2026-11-27T10:00:00Z",
  };
  const fresh = { ...cached, id: "fresh", body: "Fresh note" };
  const savedBody = "Saved note";
  type CommentReadError = { readonly code: "denied" | "unavailable" };
  type CommentPage = {
    readonly rows: readonly (typeof cached)[];
    readonly nextCursor: string | null;
  };
  class ReadComments extends Context.Service<
    ReadComments,
    (cursor: string | null) => Effect.Effect<CommentPage, CommentReadError>
  >()("test/ReadComments") {}
  class SaveComment extends Context.Service<
    SaveComment,
    (id: string, body: string) => typeof cached
  >()("test/SaveComment") {}
  const unavailable = Effect.fail<CommentReadError>({ code: "unavailable" });
  const firstPages: Effect.Effect<CommentPage, CommentReadError>[] = [
    Effect.succeed({ rows: [cached], nextCursor: "older" }),
    unavailable,
    Effect.succeed({ rows: [fresh], nextCursor: null }),
  ];
  const olderPages = [
    unavailable,
    Effect.fail<CommentReadError>({ code: "denied" }),
  ];
  const explorer = RecordExplorer.makeWithComments({
    ...options,
    load: () => Repairs.useSync((rows) => rows),
    inspect: () => RepairDetails.useSync((detail) => detail),
    inspector: (h, detail) => [h.output(detail.ticket)],
    comments: {
      list: (_row, cursor) => ReadComments.use((read) => read(cursor)),
      post: (_row, id, body) => SaveComment.useSync((save) => save(id, body)),
      classifyError: (error) =>
        error.code === "denied"
          ? { denied: true, message: "Access denied" }
          : { denied: false, message: "Please retry" },
    },
  });
  const sources = Layer.mergeAll(
    Layer.succeed(Repairs, [a]),
    Layer.succeed(RepairDetails, { ...a, ticket: "Resolved repair" }),
    Layer.succeed(ReadComments, (cursor) =>
      Effect.suspend(
        () =>
          (cursor === null ? firstPages : olderPages).shift() ??
          Effect.die("Unexpected comment read"),
      ),
    ),
    Layer.succeed(SaveComment, (id, body) => {
      const saved = { ...cached, id, body };
      firstPages.push(
        Effect.succeed({ rows: [fresh, saved], nextCursor: null }),
      );
      return saved;
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(explorer, {});
      const alert = HtmlLocator.role("alert");
      const retry = "Retry loading comments";
      const previous = Locator.text(cached.body);
      yield* play.click("Inspect A17");
      yield* play.expect(Locator.tag("output")).toHaveText("Resolved repair");
      yield* play.expect(previous).toExist();
      yield* play.click("Load older comments");
      yield* play.expect(alert).toHaveText("Please retry");
      yield* play.expect(previous).toExist();

      yield* play.click(retry);
      yield* play.expect(alert).toHaveText("Access denied");
      yield* play.expect(previous).toBeAbsent();
      yield* play.click(retry);
      yield* play.expect(alert).toHaveText("Please retry");
      yield* play.expect(previous).toBeAbsent();

      yield* play.click(retry);
      yield* play.expect(Locator.text(fresh.body)).toExist();
      yield* play.expect(previous).toBeAbsent();
      yield* play.type(comment, savedBody);
      yield* play.click("Post comment");
      yield* play.expect(comment).toHaveValue("");
      yield* play.expect(Locator.text(savedBody)).toExist();
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), sources])),
  );
});
