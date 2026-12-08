import type { Thread } from "./discussion";
import { investigationLink } from "./model";
import type { Workspace } from "./domain";
import type { Filters } from "./model";

export function commentHref(thread: Thread, commentId: number) {
  const { target } = thread;
  return target.kind === "incident"
    ? investigationLink({
        incident: target.id,
        lens: "activity",
        comment: String(commentId),
      })
    : `#rule/${target.id}?view=discussion&comment=${commentId}`;
}

export function incidentQuotes(w: Workspace, id: string) {
  return (w.threads ?? []).flatMap((t) =>
    t.target.kind === "incident" && t.target.id === id
      ? t.comments.map((c) => ({
          id: c.id,
          label: c.actor + " · " + c.text.replace(/\s+/g, " ").slice(0, 100),
          quote: [
            c.actor + " · " + new Date(c.at).toISOString(),
            c.text,
            commentHref(t, c.id),
          ].join("\n"),
        }))
      : [],
  );
}

export function discussionDrafts(
  w: Workspace,
  drafts: Readonly<Record<string, string>>,
  { path, filters }: { path: string; filters: Filters },
) {
  if (path === "telemetry" && filters.comment && filters.incident)
    return { ...drafts, ["activity:" + filters.incident]: "" };
  if (
    !path.startsWith("rule/") ||
    filters.view !== "discussion" ||
    !filters.fromComment
  )
    return drafts;
  const id = path.slice(5);
  for (const thread of w.threads ?? []) {
    if (thread.target.kind !== "incident") continue;
    const c = thread.comments.find((c) => String(c.id) === filters.fromComment);
    if (!c) continue;
    const href = commentHref(thread, c.id);
    const key = "rule:" + id;
    const draft = drafts[key] ?? "";
    if (draft.includes(href)) return drafts;
    const quote = [thread.target.id + " · " + c.actor, c.text, href].join("\n");
    return {
      ...drafts,
      [key]: [draft, quote].filter(Boolean).join("\n\n") + "\n\n",
      ...(!draft && { ["version:" + id]: "" }),
    };
  }
  return drafts;
}
