import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyDrafts,
  editTicket,
  clearTicket,
  readDrafts,
  writeDrafts,
  ticketDraftKey,
  ticketBaseline,
  type TicketDraft,
} from "./handoff-drafts";
import { seed } from "./seed";

const snapshot = { revision: 0, workspace: seed(1_800_000_000_000) };
const triage = (
  id: string,
  note: string,
): Extract<TicketDraft, { kind: "triage" }> => ({
  kind: "triage",
  ids: [id],
  patch: {},
  note,
});
const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
};

test("reload retains exclusions, pin interpretation drafts, and next steps", () => {
  const storage = memory();
  const draft = {
    ...emptyDrafts(),
    omittedPins: [7],
    drafts: { "9": "Need a rollback comparison" },
    draftBases: { "9": "Original" },
    handoffNotes: { "INC-1113": "Compare unaffected devices" },
  };
  writeDrafts(storage, draft);
  assert.deepEqual(readDrafts(storage), draft);
});

test("triage drafts restore independently by incident, with an explicit discard affecting only that incident", () => {
  const first = triage("INC-1113", "Compare pool capacity");
  const second = triage("INC-1114", "Inspect upstream latency");
  const storage = memory();
  const state = editTicket(
    editTicket(emptyDrafts(), first, snapshot),
    second,
    snapshot,
  );
  writeDrafts(storage, state);
  const restored = readDrafts(storage);
  assert.deepEqual(restored.ticketDrafts[ticketDraftKey(first)]?.modal, first);
  assert.deepEqual(
    restored.ticketDrafts[ticketDraftKey(second)]?.modal,
    second,
  );
  const cleared = clearTicket(restored, first);
  assert.equal(cleared.ticketDrafts[ticketDraftKey(first)], undefined);
  assert.deepEqual(cleared.ticketDrafts[ticketDraftKey(second)]?.modal, second);
});

test("editing a restored draft does not acknowledge incident changes on the user's behalf", () => {
  const incident = snapshot.workspace.incidents[0]!;
  const draft = triage(incident.id, "Check again");
  const state = editTicket(emptyDrafts(), draft, snapshot);
  const changed = {
    ...snapshot,
    revision: 1,
    workspace: {
      ...snapshot.workspace,
      incidents: snapshot.workspace.incidents.map((i) =>
        i.id === incident.id ? { ...i, owner: "Changed owner" } : i,
      ),
    },
  };
  const updated = editTicket(
    state,
    { ...draft, note: "Check the latest data" },
    changed,
  );
  assert.notEqual(
    updated.ticketDrafts[ticketDraftKey(draft)]?.baseline,
    ticketBaseline(draft, changed),
  );
});

test("report drafts from fleet handoffs do not replace manual report drafts", () => {
  const fields = {
    title: "Fleet regression",
    description: "Two pins",
    device: "",
    version: "",
    severity: "Unrated",
    owner: "",
  } as const;
  const fleet: TicketDraft = { kind: "report", source: "", fields };
  const manual: TicketDraft = {
    kind: "report",
    fields: { ...fields, title: "Manual report" },
  };
  const state = editTicket(
    editTicket(emptyDrafts(), fleet, snapshot),
    manual,
    snapshot,
  );
  assert.equal(Object.keys(state.ticketDrafts).length, 2);
});

test("malformed stored drafts cannot enter the model", () => {
  const storage = memory();
  storage.setItem(
    "incident-workbench.drafts.v1",
    JSON.stringify({ drafts: { "1": 42 } }),
  );
  assert.deepEqual(readDrafts(storage), emptyDrafts());
});

test("a plain triage draft and an evidence handoff for that incident stay independent", () => {
  const plain = triage("INC-1113", "Assign to an investigator");
  const handoff = { ...plain, source: "INC-1113", note: "Two supporting pins" };
  const state = editTicket(
    editTicket(emptyDrafts(), plain, snapshot),
    handoff,
    snapshot,
  );
  assert.equal(Object.keys(state.ticketDrafts).length, 2);
  assert.deepEqual(
    clearTicket(state, handoff).ticketDrafts[ticketDraftKey(plain)]?.modal,
    plain,
  );
});

test("regenerating a stale handoff replaces its evidence while preserving assignment edits", async () => {
  const { resolveHandoff, hasTicketEdits } = await import("./handoff-drafts");
  const draft: TicketDraft = {
    kind: "triage",
    ids: ["INC-1113"],
    patch: { owner: "Diagnostics Agent" },
    note: "Old edited evidence",
    source: "INC-1113",
    generated: "Old evidence",
    regeneration: "Selected evidence",
  };
  assert.deepEqual(resolveHandoff(draft, true), {
    kind: "triage",
    ids: ["INC-1113"],
    patch: { owner: "Diagnostics Agent" },
    note: "Selected evidence",
    source: "INC-1113",
    generated: "Selected evidence",
  });
  const kept = resolveHandoff(draft, false);
  assert.equal(kept.kind === "triage" && kept.note, "Old edited evidence");
  assert.equal(kept.regeneration, undefined);
  assert.equal(hasTicketEdits(triage("INC-1113", "")), false);
});
