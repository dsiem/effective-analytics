import { icon } from "@dsiem/ui-controls";
import { title as pageTitle, type H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { responder } from "./people";
import type { Workspace } from "./domain";
import { commentHref } from "./discussion-navigation";
import { M, type Model, type Msg } from "./model";
import {
  emptyResults,
  date,
  field,
  menuField,
  ownerBadge,
  searchField,
  select,
} from "./ui";

const mentionPattern = (responder: string) =>
  new RegExp(`(?<![\\w@])(@${responder})(?!\\w)`, "i");

export function unreadMentions(w: Workspace, responder: string) {
  const pattern = mentionPattern(responder);
  let count = 0;
  for (const thread of w.threads ?? [])
    for (const c of thread.comments)
      if (!c.readBy?.includes(responder) && pattern.test(c.text)) count++;
  return count;
}

export function mentionInbox(h: H<Msg>, m: Model) {
  const w = m.snapshot.workspace;
  const scope = m.filters.scope ?? "mentions";
  const search = (q: string) => M.Filter({ filters: { ...m.filters, q } });
  const q = m.filters.q?.trim().toLowerCase() ?? "";
  const pattern = mentionPattern(m.responder);
  const rows = (w.threads ?? [])
    .flatMap((thread) => {
      const t = thread.target;
      const title =
        t.kind === "incident"
          ? t.id +
            " · " +
            (w.incidents.find((i) => i.id === t.id)?.title ?? "Incident")
          : (w.rules.find((r) => r.id === t.id)?.name ?? t.id) +
            (t.version === null
              ? " · All versions"
              : " · Family v" + t.version);
      return thread.comments.flatMap((c) => {
        const mentioned = pattern.test(c.text);
        const unread = mentioned && !c.readBy?.includes(m.responder);
        if (scope === "unread" ? !unread : scope !== "all" && !mentioned)
          return [];
        if (
          q &&
          ![title, c.text, c.actor].some((s) => s.toLowerCase().includes(q))
        )
          return [];
        return [{ thread, c, title, mentioned, unread }];
      });
    })
    .sort((a, b) => b.c.id - a.c.id);
  return h.section.class("ir-report iw-mentions").children(
    pageTitle(
      h,
      "Mentions",
      "Find comments from incidents and detection rules.",
    ),
    h.div.class("iw-mention-tools").children(
      menuField(
        h,
        "Demo responder",
        responder(h, m.responder, (name) => M.Responder({ name })),
      ),
      menuField(
        h,
        "Show",
        select<Msg>(
          h,
          "Show comments",
          scope,
          [
            ["mentions", "My mentions"],
            ["unread", "Unread mentions"],
            ["all", "All comments"],
          ],
          (value) => M.Filter({ filters: { ...m.filters, scope: value } }),
        ),
      ),
      field(
        h,
        "Search comments",
        searchField(h, {
          label: "Search comments",
          placeholder: "Text, author, incident or rule",
          value: m.filters.q ?? "",
          onInput: search,
        }),
      ),
    ),
    !rows.length &&
      emptyResults(
        h,
        q
          ? "No matching comments"
          : scope === "all"
            ? "No comments yet"
            : scope === "unread"
              ? "No unread mentions"
              : "No mentions for " + m.responder,
        q
          ? button(h, { label: "Clear search", onClick: search("") })
          : scope !== "all" &&
              button(h, {
                label: "Show all comments",
                onClick: M.Filter({ filters: { ...m.filters, scope: "all" } }),
              }),
      ),
    rows.length > 0 &&
      h.div.class("iw-mention-list").children(
        rows.map(({ thread, c, title, mentioned, unread }) =>
          h.article
            .key(String(c.id))
            .class("iw-mention", unread && "iw-mention-unread")
            .children(
              h.span
                .class("iw-mention-marker")
                .attr("aria-hidden", "true")
                .children(
                  icon(
                    h,
                    thread.target.kind === "incident" ? "activity" : "layers",
                  ),
                ),
              h.div
                .class("iw-mention-content")
                .children(
                  h.div
                    .class("iw-mention-heading")
                    .children(
                      h.a
                        .class("iw-row-link")
                        .attr("href", commentHref(thread, c.id))
                        .children(title),
                      unread && h.strong.children("Unread"),
                      h.small
                        .class(thread.resolved && "is-resolved")
                        .children(
                          thread.resolved ? "Resolved thread" : "Open thread",
                        ),
                    ),
                  h.div
                    .class("iw-mention-meta")
                    .children(
                      ownerBadge(h, c.actor),
                      h.time.children(date(c.at)),
                    ),
                  h.p.children(
                    c.text
                      .split(pattern)
                      .map((part, index) =>
                        index % 2 ? h.mark.children(part) : part,
                      ),
                  ),
                ),
              mentioned &&
                button(h, {
                  label: unread ? "Mark read" : "Mark unread",
                  className: "iw-mention-action",
                  variant: "ghost",
                  size: "small",
                  disabled: m.saving,
                  onClick: M.Save({
                    change: {
                      kind: "readMention",
                      actor: m.responder,
                      comment: c.id,
                      read: unread,
                    },
                  }),
                }),
            ),
        ),
      ),
  );
}
