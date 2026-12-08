import { searchSelect } from "./search-picker";
import { icon } from "@dsiem/ui-controls";
import type { Child, H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import type { Comment, Thread, ThreadTarget } from "./discussion";
import { responders, versions, type Incident } from "./domain";
import { investigationLink, M, type Model, type Msg } from "./model";
import { date, menuField, ownerBadge } from "./ui";
import { commentHref } from "./discussion-navigation";

function linkLabel(hash: string) {
  const query = new URLSearchParams(hash.split("?")[1]);
  if (query.has("comment"))
    return hash.startsWith("#rule/")
      ? "Open rule comment"
      : "Open incident comment";
  if (/^#(?:telemetry|observations)\?/.test(hash))
    return "Reopen telemetry window";
  return hash;
}

export function linkedText(h: H<Msg>, text: string, enabled: boolean) {
  if (!enabled) return text;
  return text
    .split(
      /(?<!\S)(#(?:telemetry|observations|inbox|dashboard|mentions|rules|rule\/[\w.-]+)(?:\?\S+?)?)(?=[.,;:!)]*(?:\s|$))/g,
    )
    .map((part, index) =>
      index % 2
        ? h.a
            .class("iw-text-link")
            .attr("href", part)
            .attr("title", part)
            .on("click", M.Open({ modal: null }))
            .children(linkLabel(part))
        : part,
    );
}

const draft = (key: string, text: string) => M.CommentDraft({ key, text });
const append = (text: string, addition: string) =>
  [text.trimEnd(), addition].filter(Boolean).join("\n\n");

function composer(
  h: H<Msg>,
  m: Model,
  target: ThreadTarget,
  { reply, context }: { reply?: number; context?: Child<Msg> } = {},
) {
  const key =
    reply === undefined ? target.kind + ":" + target.id : "reply:" + reply;
  const text = m.commentDrafts[key] ?? "";
  const actor = m.responder;
  const label = reply === undefined ? "Comment" : "Reply";
  const { workspace } = m.snapshot;
  const pins =
    target.kind === "incident"
      ? (workspace.pins ?? []).filter((p) => p.incident === target.id)
      : [];
  const mention = text.match(/(?:^|\s)@([^@\n]*)$/)?.[1];
  const suggestions =
    mention === undefined
      ? []
      : responders.filter((name) =>
          name.toLowerCase().startsWith(mention.toLowerCase()),
        );
  return h.section
    .key(key)
    .class("dc-compose", reply !== undefined && "dc-compose-reply")
    .children(
      h.div
        .class("dc-row", "dc-compose-heading")
        .children(ownerBadge(h, actor), context),
      h.textarea
        .class("wb-input")
        .attrs({
          "aria-label": label,
          rows: "2",
          placeholder:
            reply === undefined
              ? "Ask a question or share a finding…"
              : "Write a reply…",
          disabled: m.saving ? "disabled" : undefined,
        })
        .value(text)
        .on("input", (e) => draft(key, e.value)),
      suggestions.length > 0 &&
        h.div
          .class("dc-row")
          .attrs({ role: "group", "aria-label": "Mention a responder" })
          .children(
            suggestions.map((name) =>
              button(h, {
                label: "@" + name,
                size: "small",
                onClick: draft(
                  key,
                  text.slice(0, text.lastIndexOf("@")) + "@" + name + " ",
                ),
              }),
            ),
          ),
      h.div.class("dc-row", "dc-compose-actions").children(
        pins.length > 0 &&
          searchSelect(
            h,
            "Reference pinned evidence",
            "",
            [
              ["", "Reference pinned evidence"],
              ...pins.map((p) => [String(p.id), p.title] as const),
            ],
            (value) => {
              const pin = pins.find((p) => String(p.id) === value);
              return draft(
                key,
                pin
                  ? append(
                      text,
                      pin.title +
                        "\n" +
                        investigationLink({ ...pin.filters, pin: value }),
                    )
                  : text,
              );
            },
            { search: "pins", key: "pins:" + key },
          ),
        h.small.children("Type @ to mention a responder."),
        button(h, {
          className: "dc-post",
          label: "Post " + label.toLowerCase(),
          variant: "primary",
          size: "small",
          disabled: m.saving || !text.trim(),
          onClick: M.Save({
            change:
              reply === undefined
                ? { kind: "comment", target, actor, text }
                : { kind: "reply", thread: reply, actor, text },
          }),
        }),
      ),
    );
}

function discussAction(
  h: H<Msg>,
  m: Model,
  incident: Incident,
  comment: Comment,
) {
  const rules = m.snapshot.workspace.rules;
  if (!rules.length) return;
  const source = rules.find((rule) => rule.id === incident.ruleId);
  const href = (id: string) =>
    "#rule/" + id + "?view=discussion&fromComment=" + comment.id;
  const label = "Discuss on rule";
  const content = [icon(h, "message-square"), h.span.children(label)];
  if (source)
    return {
      action: h.a
        .class("dc-tool")
        .attrs({
          href: href(source.id),
          "aria-label": label,
          title: "Start discussion on " + source.name,
        })
        .children(...content),
    };
  const key = "destination:" + comment.id;
  const toggle = "choose-rule:" + comment.id;
  const open = m.commentDrafts[toggle] === "yes";
  const id = m.commentDrafts[key] ?? "";
  return {
    action: h.button
      .class("dc-tool")
      .attrs({
        type: "button",
        "aria-label": label,
        title: "Choose a rule to discuss this comment",
        "aria-expanded": open ? "true" : "false",
      })
      .on("click", draft(toggle, open ? "" : "yes"))
      .children(...content),
    chooser:
      open &&
      h.div.class("dc-row", "dc-chooser").children(
        searchSelect(
          h,
          "Discussion rule",
          id,
          [
            ["", "Choose a rule…"],
            ...rules.map((r) => [r.id, r.name] as const),
          ],
          (value) => draft(key, value),
          { search: "rules", key },
        ),
        id &&
          h.a
            .class("iw-text-link iw-line")
            .attr("href", href(id))
            .children("Open draft", icon(h, "arrow-up-right")),
      ),
  };
}

function conversation(h: H<Msg>, m: Model, t: Thread, incident?: Incident) {
  const expanded = "expanded:" + t.id;
  const replying = m.commentDrafts[expanded] === "yes";
  const scope =
    t.target.kind === "rule"
      ? t.target.version === null
        ? "Entire rule"
        : "Version " + t.target.version
      : null;
  const comments = t.comments.map((comment, index) => {
    const href = commentHref(t, comment.id);
    const discussion = incident
      ? discussAction(h, m, incident, comment)
      : undefined;
    const selected = m.filters.comment === String(comment.id);
    return h.article
      .key(String(comment.id))
      .class("dc-comment", index > 0 && "dc-reply", selected && "dc-selected")
      .attrs({
        id: "comment-" + comment.id,
        tabindex: "-1",
      })
      .children(
        h.header
          .class("dc-row")
          .children(
            incident
              ? h.strong.children(comment.actor)
              : ownerBadge(h, comment.actor),
            incident &&
              h.span
                .class("dc-kind")
                .children(index === 0 ? "Comment" : "Reply"),
            h.time.children(date(comment.at)),
            index === 0 && scope && h.span.class("dc-scope").children(scope),
            index === 0 &&
              t.resolved &&
              h.strong
                .class("dc-resolved")
                .children(icon(h, "check"), "Resolved"),
            h.div
              .class("dc-tools")
              .children(
                discussion?.action,
                h.a
                  .class("dc-tool")
                  .attr("href", href)
                  .attr("aria-label", "Link to comment")
                  .attr("title", "Link to comment")
                  .children(icon(h, "link")),
              ),
          ),
        h.p.children(linkedText(h, comment.text, true)),
        discussion?.chooser,
      );
  });
  const earlier = t.comments.slice(1, -1);
  const selected = earlier.find((c) => String(c.id) === m.filters.comment);
  return h.section
    .key("thread:" + t.id)
    .class("dc-thread", t.resolved && "dc-thread-resolved")
    .children(
      earlier.length < 2
        ? comments
        : [
            comments[0],
            h.details
              .key("earlier-" + (selected?.id ?? ""))
              .class("dc-earlier")
              .attrs({ open: selected ? "" : undefined })
              .children(
                h.summary.children(earlier.length + " earlier replies"),
                comments.slice(1, -1),
              ),
            comments.at(-1),
          ],
      h.footer.class("dc-row", "dc-thread-actions").children(
        !t.resolved &&
          button(h, {
            label: replying ? "Close reply" : "Reply",
            size: "small",
            onClick: draft(expanded, replying ? "" : "yes"),
          }).attr("aria-expanded", replying ? "true" : "false"),
        button(h, {
          label: t.resolved ? "Reopen thread" : "Resolve thread",
          size: "small",
          variant: "ghost",
          disabled: m.saving,
          onClick: M.Save({
            change: {
              kind: "resolveThread",
              thread: t.id,
              resolved: !t.resolved,
              actor: m.responder,
            },
          }),
        }),
      ),
      replying && !t.resolved && composer(h, m, t.target, { reply: t.id }),
    );
}

const latest = (thread: Thread) => thread.comments.at(-1)?.at ?? 0;

function timelineEntry(
  h: H<Msg>,
  key: string,
  kind: "thread" | "update",
  body: Child<Msg>,
) {
  return h.li
    .key(key)
    .class("dc-entry", "dc-entry-" + kind)
    .children(
      h.span
        .class("dc-marker")
        .attr("aria-hidden", "true")
        .children(icon(h, kind === "thread" ? "message-square" : "activity")),
      body,
    );
}

export function activity(
  h: H<Msg>,
  m: Model,
  i: Incident,
  placement: "sidebar" | "workspace",
) {
  const key = "activity:" + i.id;
  const filter = m.commentDrafts[key] || "All";
  const threads = (m.snapshot.workspace.threads ?? []).filter(
    (t) => t.target.kind === "incident" && t.target.id === i.id,
  );
  const entries: { at: number; body: Child<Msg> }[] = [];
  if (filter !== "Updates")
    for (const t of threads)
      entries.push({
        at: latest(t),
        body: timelineEntry(
          h,
          "thread:" + t.id,
          "thread",
          conversation(h, m, t, i),
        ),
      });
  if (filter !== "Comments")
    for (const [index, item] of i.history.entries())
      entries.push({
        at: item.at,
        body: timelineEntry(
          h,
          "update:" + (i.history.length - index),
          "update",
          h.section
            .class("dc-update")
            .children(
              h.header
                .class("dc-row")
                .children(
                  item.actor && h.strong.children(item.actor),
                  h.span.class("dc-kind").children("Update"),
                  h.time.children(date(item.at)),
                  item.detectionUpdateId &&
                    h.span
                      .class("dc-scope")
                      .children("Evidence update " + item.detectionUpdateId),
                ),
              h.p.children(linkedText(h, item.text, !m.saving)),
            ),
        ),
      });
  const panel = h.section.class("iw-history", "dc-activity").children(
    h.header.class("dc-row", "dc-heading").children(
      placement === "workspace" && h.h3.children("Activity"),
      h.nav
        .class("dc-row", "dc-filters")
        .attr("aria-label", "Activity filters")
        .children(
          ["All", "Comments", "Updates"].map((value) =>
            button(h, {
              label: value,
              size: "small",
              variant: "ghost",
              onClick: draft(key, value),
            }).attr("aria-pressed", filter === value ? "true" : "false"),
          ),
        ),
    ),
    filter !== "Updates" && composer(h, m, { kind: "incident", id: i.id }),
    entries.length
      ? h.ol
          .class("dc-timeline")
          .attr("role", "list")
          .children(
            entries.sort((a, b) => b.at - a.at).map((item) => item.body),
          )
      : h.p
          .class("dc-empty")
          .children(
            filter === "Comments" ? "No comments yet." : "No updates yet.",
          ),
  );
  return placement === "sidebar"
    ? h.details
        .key(key)
        .class("iw-details-disclosure")
        .children(h.summary.children("Activity"), panel)
    : panel;
}

export function ruleDiscussion(h: H<Msg>, m: Model, id: string) {
  const { workspace } = m.snapshot;
  const key = "version:" + id;
  const history = versions(workspace, id)
    .filter((v) => v.rules.some((rule) => rule.id === id))
    .reverse();
  const version =
    history.find((v) => String(v.number) === m.commentDrafts[key])?.number ??
    null;
  const threads = (workspace.threads ?? [])
    .filter((t) => t.target.kind === "rule" && t.target.id === id)
    .sort((a, b) => latest(b) - latest(a));
  return h.section.class("wb-card", "dc-rule").children(
    h.header
      .class("dc-row", "dc-heading")
      .children(
        h.h2.children("Discussion"),
        h.small.children(
          threads.filter((t) => !t.resolved).length +
            " open · " +
            threads.filter((t) => t.resolved).length +
            " resolved",
        ),
      ),
    composer(
      h,
      m,
      { kind: "rule", id, version },
      {
        context: menuField(
          h,
          "Comment on",
          searchSelect(
            h,
            "Comment on",
            String(version ?? ""),
            [
              ["", "Entire rule"],
              ...history.map(
                (v) => [String(v.number), "Version " + v.number] as const,
              ),
            ],
            (value) => draft(key, value),
            { search: "versions" },
          ),
        ),
      },
    ),
    threads.length
      ? h.ol
          .class("dc-timeline")
          .attr("role", "list")
          .children(
            threads.map((t) =>
              timelineEntry(
                h,
                "thread:" + t.id,
                "thread",
                conversation(h, m, t),
              ),
            ),
          )
      : h.p
          .class("dc-empty")
          .children(
            "No comments yet. Use a thread to discuss the rule or a specific version.",
          ),
  );
}
