import { Schema as S } from "effect";

export const ThreadTarget = S.Union([
  S.Struct({ kind: S.Literal("incident"), id: S.String }),
  S.Struct({ kind: S.Literal("rule"), id: S.String, version: S.NullOr(S.Int) }),
]);
export type ThreadTarget = typeof ThreadTarget.Type;

export const Comment = S.Struct({
  id: S.Int,
  at: S.Finite,
  actor: S.String,
  text: S.String,
  readBy: S.optionalKey(S.Array(S.String)),
});
export type Comment = typeof Comment.Type;

export const Thread = S.Struct({
  id: S.Int,
  target: ThreadTarget,
  comments: S.Array(Comment),
  resolved: S.Boolean,
});
export type Thread = typeof Thread.Type;

export const DiscussionChange = S.Union([
  S.Struct({
    kind: S.Literal("readMention"),
    actor: S.String,
    comment: S.Int,
    read: S.Boolean,
  }),
  S.Struct({
    kind: S.Literal("comment"),
    target: ThreadTarget,
    actor: S.String,
    text: S.String,
  }),
  S.Struct({
    kind: S.Literal("reply"),
    thread: S.Int,
    actor: S.String,
    text: S.String,
  }),
  S.Struct({
    kind: S.Literal("resolveThread"),
    thread: S.Int,
    resolved: S.Boolean,
    actor: S.String,
  }),
]);
export type DiscussionChange = typeof DiscussionChange.Type;

export function updateThreads(
  threads: readonly Thread[],
  change: DiscussionChange,
  id: number,
  at: number,
): readonly Thread[] {
  const actor = change.actor.trim();
  if (!actor) throw Error("Enter your name.");
  if (change.kind === "readMention") {
    for (const thread of threads) {
      const found = thread.comments.find((c) => c.id === change.comment);
      if (!found) continue;
      const readers = found.readBy ?? [];
      if (readers.includes(actor) === change.read) return threads;
      const readBy = change.read
        ? [...readers, actor]
        : readers.filter((name) => name !== actor);
      const comments = thread.comments.map((c) =>
        c === found ? { ...c, readBy } : c,
      );
      return threads.map((t) => (t === thread ? { ...t, comments } : t));
    }
    throw Error("Unknown comment.");
  }
  function comment(body: string): Comment {
    const text = body.trim();
    if (!text) throw Error("Enter a comment.");
    return { id, at, actor, text };
  }
  if (change.kind === "comment")
    return [
      {
        id,
        target: change.target,
        comments: [comment(change.text)],
        resolved: false,
      },
      ...threads,
    ];
  const thread = threads.find((t) => t.id === change.thread);
  if (!thread) throw Error("Unknown discussion thread.");
  if (change.kind === "reply" && thread.resolved)
    throw Error("Reopen the thread before replying.");
  const updated =
    change.kind === "reply"
      ? { ...thread, comments: [...thread.comments, comment(change.text)] }
      : { ...thread, resolved: change.resolved };
  return threads.map((t) => (t === thread ? updated : t));
}
