import type { Draft, Ticket } from "../../../shared/tickets";
import { edit } from "./editor";
import { filterControls } from "./filters";
import { ticketList } from "./list";
import { code, groups, sorts, TicketQueue, views, type View } from "./queue";
import { button, el, icon, select, tool, type Icon } from "./ui";
import "./style.css";

const symbols: Record<View, Icon> = {
  "Active tickets": "inbox",
  "Closed tickets": "closed",
  "All tickets": "all",
};

function message(reason: unknown) {
  return reason instanceof Error
    ? reason.message
    : "Could not update the queue.";
}
export function mount(demo: boolean, root: HTMLElement) {
  const events = new AbortController();
  const host = el("div", "ticket-workspace");
  root.replaceChildren(host);

  const queue = new TicketQueue();
  const sidebar = el("aside");
  const storage = el("span", "storage");
  const heading = el("h1");
  const search = el("input");
  search.type = "search";
  search.placeholder = "Search tickets…";
  search.setAttribute("aria-label", "Search tickets");

  const error = el("div", "error");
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

  function report(reason: unknown) {
    error.textContent = message(reason);
    error.focus();
  }
  function resetControls() {
    search.value = queue.search;
    list.expandAll();
  }
  function clear() {
    queue.clear();
    resetControls();
    render();
  }
  function navigate(view: View) {
    queue.view = view;
    clear();
    heading.focus();
    window.scrollTo(0, 0);
  }
  function nav() {
    const nav = el("nav");
    for (const view of views) {
      const link = button("", () => navigate(view), undefined, "link");
      link.append(
        icon(symbols[view]),
        el("span", "truncate", view),
        el("span", "number", String(queue.count(view))),
      );
      link.setAttribute("aria-pressed", String(queue.view === view));
      nav.append(link);
    }
    return nav;
  }
  function open(previous?: Ticket, defaults: Partial<Draft> = {}) {
    if (!queue.ready || queue.busy) return;
    const dialog = edit(
      host,
      queue.categories,
      previous,
      { category: queue.category, ...defaults },
      (draft) => commit(draft, previous),
    );
    dialog.addEventListener("close", () => {
      if (host.isConnected && document.activeElement === document.body) {
        const target = previous
          ? (host.querySelector<HTMLElement>("#ticket-" + previous.id) ??
            heading)
          : create;
        target.focus({ preventScroll: true });
      }
    });
  }
  async function commit(draft: Draft, previous?: Ticket) {
    error.replaceChildren();
    try {
      const saved = await queue.commit(draft, previous);
      if (!host.isConnected) return;
      if (!previous) resetControls();
      const action = !previous
        ? "created"
        : previous.status === saved.status
          ? "saved"
          : "moved to " + saved.status;
      announce(code(saved) + " " + action);
    } finally {
      if (host.isConnected) render();
    }
  }
  function examples() {
    try {
      queue.examples();
      navigate("Active tickets");
    } catch (reason) {
      report(reason);
    }
  }
  const list = ticketList(queue, heading, {
    open,
    commit,
    clear,
    examples,
    report,
  });
  const filters = filterControls(queue, clear, render);
  function render() {
    sidebar.replaceChildren(nav());
    heading.textContent = queue.view;
    storage.replaceChildren(
      icon(queue.local ? "device" : "cloud"),
      queue.ready
        ? queue.local
          ? "This browser only"
          : "Shared queue"
        : "Connecting…",
    );
    create.disabled = !queue.ready || queue.busy;
    filters.update();
    list.update();
  }
  async function refresh() {
    if (queue.busy) return;
    error.replaceChildren();
    refreshButton.disabled = true;
    try {
      const warning = await queue.refresh(demo);
      if (warning) error.textContent = message(warning.saveError);
    } catch (reason) {
      error.replaceChildren(
        message(reason),
        button("Retry", () => void refresh()),
      );
    } finally {
      refreshButton.disabled = false;
      if (host.isConnected) render();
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

  search.oninput = () => {
    queue.search = search.value;
    list.update();
  };
  const groupSelect = select("Group by", groups, queue.group, (group) => {
    queue.group = group;
    list.expandAll();
    list.update();
  });
  const sortSelect = select("Sort by", sorts, queue.sort, (sort) => {
    queue.sort = sort;
    list.update();
  });
  const toolbar = el(
    "div",
    "toolbar",
    el("label", "search", icon("search"), search, el("kbd", "", "/")),
    filters.toggle,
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
    "section",
    "ticket-main",
    el("header", "heading", heading, list.count, create),
    toolbar,
    filters.panel,
    error,
    list.results,
  );

  main.prepend(
    el(
      "div",
      "queue-navigation",
      sidebar,
      el("div", "queue-storage", storage, refreshButton),
    ),
  );
  host.append(main, toast);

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
