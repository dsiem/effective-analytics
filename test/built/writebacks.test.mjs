import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Effect } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import { connectReviews } from "../../apps/starter/dist/src/workflow/hosted.js";

const endpoint =
  "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres";
const viewer = (token) => ({
  "x-forwarded-user": "same-proxy-id",
  "x-forwarded-access-token": token,
});
const run = Effect.runPromise;

test("reviews use the OAuth role for RLS, retries and decisions", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const setup = await readFile(
    new URL("../../apps/starter/src/workflow/setup.sql", import.meta.url),
    "utf8",
  );
  await db.exec(`
    ${setup}
    ${setup}
    CREATE ROLE requester;
    CREATE ROLE kim;
    CREATE ROLE max;
    GRANT ea_review_user TO requester, kim, max;
    INSERT INTO ea_reviews.reviewers VALUES ('Kim','kim'), ('Max','max');
  `);
  const store = await run(connectReviews(endpoint + "/"));
  const owner = viewer("a"),
    reviewer = viewer("b"),
    other = viewer("c");
  // Only the Data API wire protocol is simulated. Run the shipped RPCs with
  // separate PostgreSQL roles, independent of any ID supplied to the app.
  const fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.redirect, "error");
    assert.equal(request.method, "POST");
    const role = new Map([
      ["Bearer a", "requester"],
      ["Bearer b", "kim"],
      ["Bearer c", "max"],
    ]).get(request.headers.get("authorization"));
    if (!role) return new Response(null, { status: 403 });
    const args = await request.json();
    assert.deepEqual(Object.keys(args), args.change ? ["change"] : []);
    const operation = args.change ? "ea_review_save" : "ea_review_queue";
    assert.equal(request.url, endpoint + "/public/rpc/" + operation);
    const { rows } = await db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL ROLE ${role}`);
      return args.change
        ? tx.query("SELECT public.ea_review_save($1::jsonb) AS result", [
            JSON.stringify(args.change),
          ])
        : tx.query("SELECT public.ea_review_queue() AS result");
    });
    return Response.json(rows[0].result);
  };
  const request = (headers, effect) =>
    run(
      effect.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(
            new Request("https://app.test", { headers }),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      ),
    );
  const list = (who) => request(who, store.list);
  const save = (who, change) => request(who, store.save(change));
  const denied = async (who, effect, tag = "Forbidden") =>
    assert.equal((await request(who, Effect.flip(effect)))._tag, tag);
  const draft = {
    _tag: "Submit",
    id: crypto.randomUUID(),
    subject: "Check amount",
    reviewer: "Kim",
    groupKey: "North",
  };
  const approve = { _tag: "Decide", id: draft.id, status: "Approved" };
  await denied({}, store.list);
  await denied(viewer("unprovisioned"), store.list);
  await denied(reviewer, store.save(draft));
  await denied(owner, store.save({ ...draft, reviewer: "Unknown" }));
  for (const subject of ["\tHidden", "🚕".repeat(61)]) {
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE requester");
        await tx.query("SELECT public.ea_review_save($1::jsonb)", [
          JSON.stringify({ ...draft, subject }),
        ]);
      }),
      { code: "23514" },
    );
  }
  const ticket = await save(owner, draft);
  assert.equal(ticket.audit.requester, "requester");
  assert.deepEqual(await save(owner, draft), ticket);
  await denied(owner, store.save({ ...draft, subject: "Changed" }), "Conflict");
  assert.deepEqual((await list(other)).tickets, []);
  assert.deepEqual((await list(reviewer)).reviewers, ["Max"]);
  assert.equal((await list(reviewer)).tickets[0].audit.assignedToMe, true);
  await denied(owner, store.save(approve));
  await denied(other, store.save(approve));
  await denied(other, store.save(draft));
  for (const column of [
    "requester",
    "reviewer_role",
    "decided_at",
    "submitted_at",
    "subject",
  ]) {
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.exec("SET LOCAL ROLE kim");
        await tx.exec(`UPDATE ea_reviews.requests SET ${column} = DEFAULT`);
      }),
      { code: "42501" },
    );
  }
  const approved = await save(reviewer, approve);
  assert.ok(approved.audit.decidedAt);
  assert.deepEqual(await save(reviewer, approve), approved);
  await denied(
    reviewer,
    store.save({ ...approve, status: "Returned" }),
    "Conflict",
  );
  await denied(owner, store.save(approve));
  assert.equal((await save(owner, draft)).status, "Approved");
  const second = { ...draft, id: crypto.randomUUID() };
  await save(owner, second);
  const results = await Promise.all(
    ["Approved", "Returned"].map((status) =>
      request(
        reviewer,
        Effect.match(store.save({ ...approve, id: second.id, status }), {
          onSuccess: (ticket) => ticket.status,
          onFailure: (error) => error._tag,
        }),
      ),
    ),
  );
  assert.equal(results.filter((status) => status === "Conflict").length, 1);
  assert.equal(
    (await save(owner, second)).status,
    results.find((status) => status !== "Conflict"),
  );
  await db.exec("DELETE FROM ea_reviews.reviewers WHERE role_name='kim'");
  await denied(reviewer, store.save(approve));
  assert.deepEqual((await list(reviewer)).tickets, []);
  assert.equal((await list(owner)).tickets.length, 2);
});
