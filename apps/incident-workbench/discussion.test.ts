import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { checkRevision, commit, readSnapshot, RequestBody } from "./changes";
import type { ThreadTarget } from "./discussion";
import { seed } from "./seed";

const initial = { revision: 7, workspace: seed(Date.UTC(2026, 11, 8)) };
const incident = initial.workspace.incidents[0]!;
const target = { kind: "incident", id: incident.id } as const;
const start = {
  kind: "comment",
  target,
  actor: " Maya ",
  text: " Check logs. ",
} as const;
const reply = {
  kind: "reply",
  thread: 8,
  actor: "Sam",
  text: "I checked.",
} as const;
const resolve = {
  kind: "resolveThread",
  thread: 8,
  actor: "Sam",
  resolved: true,
} as const;

test("discussion survives storage and preserves checks without changing the incident", () => {
  const { change } = Schema.decodeUnknownSync(RequestBody)({
    revision: 7,
    change: start,
  });
  const opened = commit(initial, change, 10);
  const answered = commit(opened, reply, 11);
  const closed = readSnapshot(
    JSON.parse(JSON.stringify(commit(answered, resolve, 12))),
  );
  assert.equal(closed.revision, 10);
  assert.equal(checkRevision(closed), 7);
  assert.deepEqual(closed.workspace.incidents, initial.workspace.incidents);
  assert.deepEqual(closed.workspace.threads, [
    {
      id: 8,
      target,
      resolved: true,
      comments: [
        { id: 8, at: 10, actor: "Maya", text: "Check logs." },
        { id: 9, at: 11, actor: "Sam", text: "I checked." },
      ],
    },
  ]);
  assert.throws(() => commit(closed, reply, 13), /Reopen/);
  const reopened = commit(closed, { ...resolve, resolved: false }, 14);
  const continued = commit(reopened, reply, 15);
  assert.equal(continued.workspace.threads?.[0]?.comments.at(-1)?.id, 12);
  assert.equal(checkRevision(continued), 7);
  const changed = commit(continued, { kind: "toggleRule", id: "restart" }, 16);
  assert.equal(changed.checkRevision, undefined);
  assert.equal(checkRevision(changed), 13);
  assert.deepEqual(changed.workspace.threads, continued.workspace.threads);
});

test("rule conversations can follow the rule or stay on an exact historical definition", () => {
  const root = initial.workspace.rules.find((r) => r.id === "restart")!;
  const child = {
    ...root,
    id: "new-child",
    name: "New child",
    parentId: root.id,
  };
  const edited = commit(initial, { kind: "rule", rule: child }, 10);
  const historical = { kind: "rule", id: root.id, version: 1 } as const;
  const general = { ...historical, version: null };
  const old = commit(edited, { ...start, target: historical }, 11);
  const both = commit(old, { ...start, target: general }, 12);
  assert.deepEqual(
    both.workspace.threads?.map((t) => t.target),
    [general, historical],
  );
  const invalid: ThreadTarget[] = [
    { ...historical, id: child.id },
    { ...historical, version: 99 },
    { ...general, id: "missing" },
    { kind: "incident", id: "missing" },
  ];
  for (const target of invalid)
    assert.throws(() => commit(both, { ...start, target }, 13), /Unknown/);
});

test("discussion rejects empty messages, anonymous changes and missing threads", () => {
  const opened = commit(initial, start, 10);
  for (const change of [start, reply, resolve])
    assert.throws(() => commit(opened, { ...change, actor: " " }, 11), /name/);
  for (const change of [start, reply])
    assert.throws(
      () => commit(opened, { ...change, text: "\n " }, 11),
      /comment/,
    );
  for (const change of [reply, resolve])
    assert.throws(() => commit(initial, change, 11), /Unknown discussion/);
});

test("mention reads persist per comment and responder, including after resolution", () => {
  const opened = commit(initial, start, 10);
  const answered = commit(
    opened,
    { ...reply, text: "@Maya @Alex check this" },
    11,
  );
  const closed = commit(answered, resolve, 12);
  const read = {
    kind: "readMention",
    actor: " Maya ",
    comment: 9,
    read: true,
  } as const;
  const seen = commit(closed, read, 13);
  assert.equal(commit(seen, read, 14), seen);
  const both = commit(seen, { ...read, actor: "Alex" }, 15);
  const unread = { ...read, read: false };
  const saved = readSnapshot(
    JSON.parse(JSON.stringify(commit(both, unread, 16))),
  );
  assert.equal(commit(saved, unread, 17), saved);
  assert.equal(checkRevision(saved), 7);
  assert.deepEqual(
    saved.workspace.threads?.[0]?.comments.map((c) => c.readBy),
    [undefined, ["Alex"]],
  );
  assert.throws(() => commit(saved, { ...read, actor: " " }, 18), /name/);
  assert.throws(
    () => commit(saved, { ...read, comment: 10 }, 18),
    /Unknown comment/,
  );
});
