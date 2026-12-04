import {
  priorities,
  statuses,
  type Draft,
  type Ticket,
} from "../../../shared/tickets";
import { addExamples, load, save } from "./store";
import { edit } from "./editor";
import { button, dot, el, icon, select, tool, type Icon } from "./ui";
import "./style.css";

const views = ["Active tickets", "Closed tickets", "All tickets"] as const;
type View = (typeof views)[number];
const symbols: Record<View, Icon> = {
  "Active tickets": "inbox",
  "Closed tickets": "closed",
  "All tickets": "all",
};
const groups = ["Category", "Status", "Priority", "None"];
const sorts = ["Recently updated", "Oldest update", "Priority first", "Title"];
const code = (ticket: Ticket) => "T-" + ticket.id;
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
function message(reason: unknown) {
  return reason instanceof Error
    ? reason.message
    : "Could not update the queue.";
}
export function mount(demo: boolean, root: HTMLElement, embedded = true) {
  const events = new AbortController();
  const host = el(
    "div",
    embedded ? "ticket-workspace embedded" : "ticket-workspace standalone",
  );
  root.replaceChildren(host);
  let tickets: readonly Ticket[] = [];
  let local = false,
    standalone = false,
    ready = false,
    busy = false;
  let view: View = "Active tickets",
    category = "",
    status = "",
    priority = "",
    group = "Category",
    sort = "Recently updated",
    filterOpen = false;
  const folded = new Set<string>();
  const sidebar = el("aside"),
    mobile = el("dialog", "drawer");
  mobile.setAttribute("aria-label", "Ticket navigation");
  const storage = el("span", "storage");
  const heading = el("h1"),
    count = el("span", "total");
  const search = el("input");
  search.type = "search";
  search.placeholder = "Search tickets…";
  search.setAttribute("aria-label", "Search tickets");
  const results = el("div", "results"),
    filters = el("div", "filters"),
    error = el("div", "error");
  error.role = "alert";
  error.tabIndex = -1;
  const toast = el("div", "toast");
  toast.role = "status";
  let timer: number | undefined;
  function announce(text: string) {
    toast.textContent = text;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => toast.replaceChildren(), 4000);
  }
  const categories = () =>
    Array.from(new Set(tickets.map((t) => t.category))).sort((a, b) =>
      a.localeCompare(b),
    );
  const inView = (t: Ticket, v: View) =>
    v === "All tickets" || (v === "Closed tickets") === (t.status === "Closed");
  function clear() {
    category = "";
    status = "";
    priority = "";
    search.value = "";
    folded.clear();
  }
  function navigate(v: View, name = "") {
    view = v;
    clear();
    category = name;
    mobile.close();
    render();
    heading.focus();
    window.scrollTo(0, 0);
  }
  function nav() {
    const n = el(
      "nav",
      "",
      ...(embedded
        ? []
        : [
            el("div", "brand", el("span", "mark", icon("logo")), "Triage"),
            el("p", "section", "Workspace"),
          ]),
    );
    function link(
      label: string,
      total: number,
      active: boolean,
      graphic: Node,
      click: () => void,
    ) {
      const b = button("", click, undefined, "link");
      b.append(
        graphic,
        el("span", "truncate", label),
        el("span", "number", String(total)),
      );
      b.setAttribute("aria-pressed", String(active));
      n.append(b);
    }
    for (const v of views)
      link(
        v,
        tickets.filter((t) => inView(t, v)).length,
        view === v,
        icon(symbols[v]),
        () => navigate(v),
      );
    if (embedded) return n;
    n.append(el("p", "section", "Categories"));
    const counts = new Map<string, number>();
    for (const t of tickets)
      if (inView(t, view))
        counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    for (const name of categories())
      link(name, counts.get(name) ?? 0, category === name, dot(name), () =>
        navigate(view, category === name ? "" : name),
      );
    if (!tickets.length)
      n.append(el("p", "hint", "Categories appear here as you add tickets."));
    if (ready && !standalone) {
      const back = el("a", "back", icon("back"), "Analytics workspace");
      back.href = demo ? "./" : "/";
      n.append(back);
    }
    return n;
  }
  function open(previous?: Ticket, defaults: Partial<Draft> = {}) {
    if (!ready || busy) return;
    const dialog = edit(
      host,
      categories(),
      previous,
      { category, ...defaults },
      (draft) => commit(draft, previous),
    );
    dialog.addEventListener("close", () => {
      if (document.activeElement === document.body) {
        (previous
          ? (document.getElementById("ticket-" + previous.id) ?? heading)
          : create
        ).focus({ preventScroll: true });
      }
    });
  }
  async function commit(draft: Draft, previous?: Ticket) {
    if (busy) throw new Error("Please wait for the current update.");
    busy = true;
    error.replaceChildren();
    try {
      const saved = await save(local, draft, previous);
      tickets = [saved, ...tickets.filter((t) => t.id !== saved.id)];
      if (!previous) {
        clear();
        view = saved.status === "Closed" ? "Closed tickets" : "Active tickets";
      }
      announce(
        code(saved) +
          (previous
            ? previous.status === saved.status
              ? " saved"
              : " moved to " + saved.status
            : " created"),
      );
    } finally {
      busy = false;
      render();
    }
  }
  function row(t: Ticket) {
    const name = button("", () => open(t), undefined, "subject");
    name.append(el("span", "id", code(t)), el("span", "title", t.title));
    name.title = t.title;
    name.id = "ticket-" + t.id;
    if (group !== "Category")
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
      (value) => {
        const next = statuses.find((s) => s === value);
        if (!next || busy) {
          state.value = t.status;
          return;
        }
        state.disabled = true;
        void commit({ ...t, status: next }, t).then(
          () => {
            const updated = document.getElementById("ticket-" + t.id);
            (
              updated?.parentElement?.querySelector("select") ?? heading
            ).focus();
          },
          (reason) => {
            error.textContent = message(reason);
            error.focus();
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
  function matching() {
    const q = search.value.trim().toLowerCase();
    const items = tickets.filter(
      (t) =>
        inView(t, view) &&
        (!category || category === t.category) &&
        (!status || status === t.status) &&
        (!priority || priority === t.priority) &&
        [code(t), t.title, t.description, t.category].some((v) =>
          v.toLowerCase().includes(q),
        ),
    );
    return items.sort((a, b) => {
      if (sort === "Title") return a.title.localeCompare(b.title);
      if (sort === "Priority first" && a.priority !== b.priority)
        return priorities.indexOf(a.priority) - priorities.indexOf(b.priority);
      return (
        (sort === "Oldest update" ? 1 : -1) *
        (a.updated - b.updated || a.id - b.id)
      );
    });
  }
  function empty() {
    const filtered = Boolean(category || status || priority || search.value);
    const first = !tickets.length;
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
            : view === "Closed tickets"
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
            : view === "Closed tickets"
              ? "Tickets you close will appear here."
              : "New and reopened tickets will appear here.",
      ),
    );
    if (filtered && !(category || status || priority))
      box.append(
        button("Clear filters", () => {
          clear();
          render();
        }),
      );
    else if (first && !filtered) {
      box.append(
        button("Create first ticket", () => open(), "plus", "primary"),
      );
      if (local)
        box.append(
          button(
            "Try sample tickets",
            () => {
              try {
                tickets = addExamples();
                navigate("Active tickets");
              } catch (e) {
                error.textContent = message(e);
              }
            },
            undefined,
            "plain",
          ),
        );
    }
    return box;
  }
  function list() {
    const items = matching();
    count.textContent = String(items.length);
    results.replaceChildren();
    if (!ready) return;
    if (!items.length) {
      results.append(empty());
      return;
    }
    const buckets = new Map<string, Ticket[]>();
    for (const t of items) {
      const key =
        group === "Category"
          ? t.category
          : group === "Status"
            ? t.status
            : group === "Priority"
              ? t.priority
              : "";
      const bucket = buckets.get(key);
      if (bucket) bucket.push(t);
      else buckets.set(key, [t]);
    }
    const order: readonly string[] =
      group === "Priority" ? priorities : group === "Status" ? statuses : [];
    for (const [key, items] of [...buckets].sort(
      ([a], [b]) => order.indexOf(a) - order.indexOf(b),
    )) {
      const section = el("section");
      if (key) {
        const toggle = button(
          "",
          () => {
            if (folded.has(key)) folded.delete(key);
            else folded.add(key);
            list();
            results
              .querySelectorAll<HTMLButtonElement>(".toggle")
              [index]?.focus();
          },
          folded.has(key) ? "right" : "down",
          "toggle",
        );
        const index = results.children.length;
        toggle.setAttribute("aria-expanded", String(!folded.has(key)));
        if (group === "Category") toggle.append(dot(key));
        toggle.append(
          el("span", "truncate", key),
          el("span", "number", String(items.length)),
        );
        const first = items[0];
        const add = tool(
          "New ticket in " + key,
          () =>
            open(
              undefined,
              group === "Category"
                ? { category: key }
                : group === "Status" && first
                  ? { status: first.status }
                  : first
                    ? { priority: first.priority }
                    : {},
            ),
          "plus",
        );
        section.append(el("header", "group", toggle, add));
      }
      if (!folded.has(key)) section.append(el("ul", "", ...items.map(row)));
      results.append(section);
    }
  }
  const filter = button(
    "Filter",
    () => {
      filterOpen = !filterOpen;
      render();
    },
    "filter",
  );
  function picker(
    label: string,
    values: string[],
    current: string,
    change: (v: string) => void,
  ) {
    const s = select(label, ["", ...values], current);
    const any = s.options[0];
    if (any) any.text = "Any " + label.toLowerCase();
    s.onchange = () => {
      change(s.value);
      filters
        .querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)
        ?.focus();
    };
    return s;
  }
  function render() {
    sidebar.replaceChildren(nav());
    heading.textContent = view;
    storage.replaceChildren(
      icon(local ? "device" : "cloud"),
      ready ? (local ? "This browser only" : "Shared queue") : "Connecting…",
    );
    create.disabled = !ready || busy;
    filter.setAttribute("aria-expanded", String(filterOpen));
    const active = [category, status, priority].filter(Boolean).length;
    filter.replaceChildren(
      icon("filter"),
      active ? "Filter · " + active : "Filter",
    );
    filters.replaceChildren();
    if (filterOpen) {
      filters.append(
        picker("Category", categories(), category, (v) => {
          category = v;
          render();
        }),
        picker(
          "Status",
          statuses.filter(
            (s) =>
              view === "All tickets" ||
              (view === "Closed tickets") === (s === "Closed"),
          ),
          status,
          (v) => {
            status = v;
            render();
          },
        ),
        picker("Priority", [...priorities], priority, (v) => {
          priority = v;
          render();
        }),
      );
    } else
      for (const [name, reset] of [
        [category, () => (category = "")],
        [status, () => (status = "")],
        [priority, () => (priority = "")],
      ] as const) {
        if (name)
          filters.append(
            button(
              name,
              () => {
                reset();
                render();
              },
              "close",
              "chip",
            ),
          );
      }
    if (active)
      filters.append(
        button(
          "Clear filters",
          () => {
            clear();
            render();
          },
          undefined,
          "plain",
        ),
      );
    list();
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    error.replaceChildren();
    refreshButton.disabled = true;
    try {
      const data = await load(demo);
      tickets = data.tickets;
      local = data.local;
      standalone = data.standalone;
      ready = true;
    } catch (e) {
      error.replaceChildren(
        message(e),
        button("Retry", () => void refresh()),
      );
    } finally {
      busy = false;
      refreshButton.disabled = false;
      render();
    }
  }
  const refreshButton = tool(
    "Refresh tickets",
    () => void refresh(),
    "refresh",
  );
  const create = button("New ticket", () => open(), "plus", "primary");
  create.title = "New ticket (N)";
  create.setAttribute("aria-keyshortcuts", "N");
  search.setAttribute("aria-keyshortcuts", "/");
  heading.tabIndex = -1;
  search.oninput = list;
  const menu = tool(
    "Open navigation",
    () => {
      mobile.replaceChildren(
        tool("Close navigation", () => mobile.close(), "close"),
        nav(),
      );
      mobile.showModal();
    },
    "menu",
  );
  menu.classList.add("menu");
  const bar = el(
    "header",
    "top",
    menu,
    icon("ticket"),
    "Tickets",
    storage,
    refreshButton,
  );
  const groupSelect = select("Group by", groups, group, (v) => {
    group = v;
    folded.clear();
    list();
  });
  const sortSelect = select("Sort by", sorts, sort, (v) => {
    sort = v;
    list();
  });
  const toolbar = el(
    "div",
    "toolbar",
    el("label", "search", icon("search"), search, el("kbd", "", "/")),
    filter,
    el(
      "label",
      "control",
      icon("group"),
      el("span", "group-label", "Group by"),
      groupSelect,
    ),
    el("label", "control sort", icon("sort"), sortSelect),
  );
  const main = el(
    embedded ? "section" : "main",
    "ticket-main",
    el("header", "heading", heading, count, create),
    toolbar,
    filters,
    error,
    results,
  );
  if (embedded) {
    main.prepend(
      el(
        "div",
        "queue-navigation",
        sidebar,
        el("div", "queue-storage", storage, refreshButton),
      ),
    );
    host.append(main, toast);
  } else host.append(sidebar, el("div", "page", bar, main), mobile, toast);
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector("dialog[open]") ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        search.focus();
      }
      if (e.key === "n") {
        e.preventDefault();
        open();
      }
    },
    { signal: events.signal },
  );
  render();
  void refresh();
  return () => {
    events.abort();
    window.clearTimeout(timer);
    host.remove();
  };
}
