import {
  priorities,
  statuses,
  type Draft,
  type Ticket,
} from "../../../shared/tickets";
import { code, type TicketQueue } from "./queue";
import { button, dot, el, icon, select, tool } from "./ui";

function age(updated: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - updated) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  if (minutes < 10080) return Math.floor(minutes / 1440) + "d ago";
  return new Date(updated).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function ticketList(
  queue: TicketQueue,
  heading: HTMLElement,
  {
    open,
    commit,
    clear,
    examples,
    report,
  }: {
    open: (previous?: Ticket, defaults?: Partial<Draft>) => void;
    commit: (draft: Draft, previous: Ticket) => Promise<void>;
    clear: () => void;
    examples: () => void;
    report: (reason: unknown) => void;
  },
) {
  const results = el("div", "results");
  const count = el("span", "total");
  const folded = new Set<string>();
  function row(t: Ticket) {
    const name = button("", () => open(t), undefined, "subject");
    name.append(el("span", "id", code(t)), el("span", "title", t.title));
    name.title = t.title;
    name.id = "ticket-" + t.id;
    if (queue.group !== "Category")
      name.append(el("span", "tag", dot(t.category), t.category));
    const level = el(
      "span",
      "priority p" + priorities.indexOf(t.priority),
      el("span", "bars", el("i"), el("i"), el("i")),
      t.priority,
    );
    const state = select(
      "Status for " + code(t),
      statuses,
      t.status,
      (next) => {
        if (queue.busy) {
          state.value = t.status;
          return;
        }
        state.disabled = true;
        void commit({ ...t, status: next }, t).then(
          () => {
            if (
              !results.isConnected ||
              document.activeElement !== document.body
            )
              return;
            const updated = results.querySelector("#ticket-" + t.id);
            (
              updated?.parentElement?.querySelector("select") ?? heading
            ).focus();
          },
          (reason) => {
            if (results.isConnected) report(reason);
          },
        );
      },
    );
    const pill = el(
      "span",
      "pill s" + statuses.indexOf(t.status),
      el("span", "indicator"),
      state,
      icon("down"),
    );
    const time = el("time", "", age(t.updated));
    time.dateTime = new Date(t.updated).toISOString();
    time.title = new Date(t.updated).toLocaleString();
    const more = tool("Edit " + code(t), () => open(t), "right");
    return el("li", "row", name, level, pill, time, more);
  }

  function empty() {
    const filtered = Boolean(queue.activeFilters || queue.search);
    const first = !queue.tickets.length;
    const box = el(
      "div",
      "empty",
      el(
        "div",
        "art",
        el("span", "paper"),
        el("span", "paper"),
        el("span", "paper", icon("ticket")),
      ),
      el(
        "h2",
        "",
        filtered
          ? "No matching tickets"
          : first
            ? "Start your queue"
            : queue.view === "Closed tickets"
              ? "No closed tickets"
              : "You’re all caught up",
      ),
      el(
        "p",
        "",
        filtered
          ? "Try a different search or clear your filters."
          : first
            ? "Create a ticket to track a request, set its priority, and follow it through to closure."
            : queue.view === "Closed tickets"
              ? "Tickets you close will appear here."
              : "New and reopened tickets will appear here.",
      ),
    );
    if (filtered && !queue.activeFilters)
      box.append(button("Clear filters", clear));
    else if (first && !filtered) {
      box.append(
        button("Create first ticket", () => open(), "plus", "primary"),
      );
      if (queue.local)
        box.append(button("Try sample tickets", examples, undefined, "plain"));
    }
    return box;
  }

  function update() {
    const matches = queue.results();
    count.textContent = String(matches.count);
    results.replaceChildren();
    if (!queue.ready) return;
    if (!matches.count) {
      results.append(empty());
      return;
    }
    for (const { label, defaults, tickets } of matches.sections) {
      const section = el("section");
      if (label) {
        const index = results.children.length;
        const toggle = button(
          "",
          () => {
            if (folded.has(label)) folded.delete(label);
            else folded.add(label);
            update();
            results
              .querySelectorAll<HTMLButtonElement>(".toggle")
              [index]?.focus();
          },
          folded.has(label) ? "right" : "down",
          "toggle",
        );
        toggle.setAttribute("aria-expanded", String(!folded.has(label)));
        if (queue.group === "Category") toggle.append(dot(label));
        toggle.append(
          el("span", "truncate", label),
          el("span", "number", String(tickets.length)),
        );
        const add = tool(
          "New ticket in " + label,
          () => open(undefined, defaults),
          "plus",
        );
        section.append(el("header", "group", toggle, add));
      }
      if (!folded.has(label)) section.append(el("ul", "", ...tickets.map(row)));
      results.append(section);
    }
  }
  return { results, count, update, expandAll: () => folded.clear() };
}
