import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Draft, empty, reconcile, SaveState } from "../src/workflow/model.js";
import { Change, type Ticket } from "../src/workflow/api.js";
import { openReviews } from "../src/workflow/store.js";

const request = {
  _tag: "Submit",
  id: randomUUID(),
  subject: "Reopen period",
  reviewer: "Sam",
  groupKey: "South",
} satisfies Change;

test("the API validates drafts and decisions independently of the form", () => {
  for (const invalid of [
    { subject: " " },
    { subject: "a".repeat(121) },
    { reviewer: "" },
    { id: "bad" },
  ])
    assert.equal(Schema.is(Change)({ ...request, ...invalid }), false);
  assert.equal(
    Schema.is(Change)({ _tag: "Decide", id: request.id, status: "Open" }),
    false,
  );
});

test("retries are safe across restarts and competing decisions cannot overwrite the first", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "reviews-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const open = openReviews(join(folder, "test.sqlite"));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* open;
        const saved = yield* store.save(request);
        assert.equal(saved.status, "Open");
      }),
    ),
  );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* open;
        yield* store.save(request);
        const conflict = (change: Change) =>
          Effect.flip(store.save(change)).pipe(
            Effect.map((error) => assert.equal(error._tag, "Conflict")),
          );
        yield* conflict({ ...request, reviewer: "Other" });
        yield* conflict({ ...request, groupKey: null });
        const approve = {
          _tag: "Decide",
          id: request.id,
          status: "Approved",
        } satisfies Change;
        yield* conflict({ ...approve, id: randomUUID() });
        const approved = yield* store.save(approve);
        assert.deepEqual(yield* store.save(approve), approved);
        yield* conflict({ ...approve, status: "Returned" });
        assert.deepEqual(yield* store.save(request), approved);
        assert.deepEqual(yield* store.list, [approved]);
      }),
    ),
  );
});

test("an uncertain review clears a draft only after the queue confirms the same submission", () => {
  const draft = Draft.init({
    subject: request.subject,
    reviewer: request.reviewer,
  });
  const ticket: Ticket = { ...request, status: "Open" };
  const submit = SaveState.Unconfirmed({ change: request });
  const queue = (...tickets: Ticket[]) =>
    AsyncResult.success({ tickets, reviewers: null });
  assert.equal(reconcile(draft, submit, queue()).state, submit);
  const mismatch = reconcile(
    draft,
    submit,
    queue({ ...ticket, groupKey: "North" }),
  );
  assert.equal(mismatch.state._tag, "Conflict");
  assert.equal(mismatch.draft, draft);
  const saved = reconcile(draft, submit, queue(ticket));
  assert.equal(saved.state._tag, "Saved");
  assert.equal(saved.draft, empty);

  const decide = SaveState.Unconfirmed({
    change: { _tag: "Decide", id: ticket.id, status: "Approved" },
  });
  assert.equal(reconcile(draft, decide, queue(ticket)).state, decide);
  const decided = reconcile(
    draft,
    decide,
    queue({ ...ticket, status: "Approved" }),
  );
  assert.equal(decided.state._tag, "Saved");
  assert.equal(decided.draft, draft);
  assert.equal(
    reconcile(draft, decide, queue({ ...ticket, status: "Returned" })).state
      ._tag,
    "Conflict",
  );
});
