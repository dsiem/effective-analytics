import assert from "node:assert/strict";
import { test } from "node:test";
import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Context, Deferred, Effect, Layer, Schema } from "effect";
import * as RunPage from "../src/run-page.js";

test("a returning form joins the pending run and retries an uncertain outcome with its original ID", async () => {
  const response = Deferred.makeUnsafe<string, string>();
  const retry = Deferred.makeUnsafe<string, string>();
  const history: string[] = [];
  const requests: string[] = [];
  let interrupted = false;
  const inventory = RunPage.make({
    name: "Inventory",
    draft: Schema.String,
    initial: "daily",
    id: Schema.String,
    summary: Schema.String,
    status: Schema.String,
    report: Schema.String,
    list: Effect.sync(() => [...history]),
    loadStatus: (id) => Effect.succeed(id),
    phase: () => ({ _tag: "Ready" }),
    loadReport: (id) => Effect.succeed(id),
    submit: (_draft, id) =>
      Effect.suspend(() => {
        requests.push(id);
        const pending = requests.length === 2 ? retry : response;
        return Deferred.await(pending).pipe(
          Effect.tap((href) =>
            Effect.sync(() => {
              history.push(href);
            }),
          ),
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              interrupted = true;
            }),
          ),
        );
      }),
    idempotency: { key: (draft) => draft, retainIdOnFailure: () => true },
    submitError: (error) => error,
    heading: () => [],
    form: () => [],
    historyEntry: (run) => ({ href: run, label: run, detail: run }),
    result: () => [],
  });
  const Workspace = Html.component({
    name: "Workspace",
    props: Schema.Struct({ showForm: Schema.Boolean }),
    model: Schema.Null,
    message: Schema.Never,
  })
    .make({
      init: () => null,
      update: ($) => $.model,
      view: (h) =>
        h.main.children(
          h.props.showForm &&
            inventory.Page(h, {
              props: { selected: null, visit: 0 },
              onEmit: () => undefined,
            }),
        ),
    })
    .pipe(Component.provide(inventory.submissionLayer));
  const submit = HtmlLocator.role("button", { name: "Start run" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Workspace, { showForm: true });
      yield* play.click(submit);
      const [firstId] = requests;
      assert.ok(firstId);
      play.root.setProps({ showForm: false });
      yield* play.expect(HtmlLocator.role("button")).toBeAbsent();
      assert.equal(interrupted, false);
      play.root.setProps({ showForm: true });
      yield* play.click(submit);
      assert.deepEqual(requests, [firstId]);
      yield* Deferred.fail(response, "Response lost");
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Response lost");
      play.root.setProps({ showForm: false });
      yield* play.expect(HtmlLocator.role("button")).toBeAbsent();
      play.root.setProps({ showForm: true });
      yield* play.click(submit);
      assert.deepEqual(requests, [firstId, firstId]);

      // The returning page can observe settlement without submitting again.
      play.root.setProps({ showForm: false });
      yield* play.expect(HtmlLocator.role("button")).toBeAbsent();
      play.root.setProps({ showForm: true });
      yield* play.expect(submit).toExist();
      const run = HtmlLocator.role("link", { name: "/runs/42" });
      yield* play.expect(run).toBeAbsent();
      yield* Deferred.succeed(retry, "/runs/42");
      yield* play.expect(run).toExist();

      yield* play.click(submit);
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Response lost");
      assert.equal(requests.length, 3);
      assert.notEqual(requests[2], firstId);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});

test("a mounted run page follows its parent's selection and emits acceptance", async () => {
  class Inventory extends Context.Service<
    Inventory,
    { readonly newId: string }
  >()("Inventory") {}
  const reportB = Deferred.makeUnsafe<string>();
  let released = false;
  const reads: string[] = [];
  const runs = RunPage.make({
    name: "SelectedRun",
    id: Schema.String,
    draft: Schema.String,
    initial: "start",
    summary: Schema.String,
    status: Schema.String,
    report: Schema.String,
    list: Effect.succeed([]),
    loadStatus: (id) => Effect.succeed(id),
    phase: () => ({ _tag: "Ready" }),
    loadReport: (id) =>
      Effect.gen(function* () {
        reads.push(id);
        const report =
          id === "B" ? yield* Deferred.await(reportB) : "Report " + id;
        return report;
      }),
    submit: () =>
      Effect.acquireRelease(
        Inventory.useSync(({ newId }) => newId),
        () =>
          Effect.sync(() => {
            released = true;
          }),
      ),
    idempotency: { key: (input) => input, retainIdOnFailure: () => false },
    submitError: String,
    heading: () => [],
    form: () => [],
    historyEntry: (id) => ({ href: "/runs/" + id, label: id, detail: "" }),
    result: (h, _, report) => [h.h2.children(report)],
  });
  const Workspace = Html.component({
    name: "RoutedWorkspace",
    props: Schema.Struct({
      selected: Schema.NullOr(Schema.String),
      visit: Schema.Int,
    }),
    model: Schema.NullOr(Schema.String),
    message: Schema.TaggedStruct("Accepted", { id: Schema.String }),
  })
    .make({
      init: () => null,
      update: (_, { id }) => id,
      view: (h, accepted) =>
        h.main.children(
          accepted &&
            h.p.attr("role", "status").children("Accepted " + accepted),
          runs.Page(h, { props: h.props, onEmit: (event) => event }),
        ),
    })
    .pipe(Component.provide(runs.submissionLayer));

  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Workspace, { selected: "A", visit: 0 });
      const report = (id: string) =>
        HtmlLocator.role("heading", { name: "Report " + id });
      yield* play.expect(report("A")).toExist();
      play.root.setProps({ selected: "B", visit: 1 });
      yield* play.expect(report("A")).toBeAbsent();
      yield* Deferred.succeed(reportB, "Report B");
      yield* play.expect(report("B")).toExist();
      play.root.setProps({ selected: null, visit: 2 });
      yield* play.expect(report("B")).toBeAbsent();
      yield* play.click(HtmlLocator.role("button", { name: "Start run" }));
      yield* play.expect(Locator.text("Accepted C")).toExist();
      assert.deepEqual(reads, ["A", "B"]);
      assert.equal(released, true);
    }).pipe(
      Effect.scoped,
      Effect.provide([
        TestHost.layer(),
        Layer.succeed(Inventory, { newId: "C" }),
      ]),
    ),
  );
});

test("reopening the same run checks access again and retries status and report independently", async () => {
  const previousReport = Deferred.makeUnsafe<string>();
  let statusReads = 0;
  let reportReads = 0;
  const runs = RunPage.make({
    name: "ReopenedRun",
    draft: Schema.String,
    initial: "",
    id: Schema.String,
    summary: Schema.String,
    status: Schema.String,
    report: Schema.String,
    list: Effect.succeed([]),
    loadStatus: () =>
      Effect.suspend(() => {
        statusReads++;
        return statusReads === 2
          ? Effect.fail("Access denied")
          : Effect.succeed("complete");
      }),
    phase: () => ({ _tag: "Ready" }),
    loadReport: () =>
      Effect.suspend(() => {
        reportReads++;
        if (reportReads === 1) return Deferred.await(previousReport);
        if (reportReads === 2) return Effect.fail("Report unavailable");
        return Effect.succeed("Authorized report");
      }),
    submit: () => Effect.succeed("A"),
    idempotency: { key: (draft) => draft, retainIdOnFailure: () => false },
    submitError: String,
    heading: () => [],
    form: () => [],
    historyEntry: (run) => ({ href: run, label: run, detail: "" }),
    result: (h, _, report) => [h.h2.children(report)],
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(runs.Page, { selected: "A", visit: 1 });
      yield* play.expect(Locator.text("Loading report…")).toExist();
      assert.equal(reportReads, 1);
      play.root.setProps({ selected: "A", visit: 2 });
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Access denied");
      yield* Deferred.succeed(previousReport, "Previous visit");
      yield* play.expect(Locator.text("Previous visit")).toBeAbsent();
      yield* play.click(HtmlLocator.role("button", { name: "Retry status" }));
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Report unavailable");
      yield* play.click(HtmlLocator.role("button", { name: "Retry report" }));
      yield* play
        .expect(HtmlLocator.role("heading", { name: "Authorized report" }))
        .toExist();
      assert.deepEqual([statusReads, reportReads], [3, 3]);
    }).pipe(
      Effect.scoped,
      Effect.provide([TestHost.layer(), runs.submissionLayer]),
    ),
  );
});
