import {
  priorities,
  statuses,
  type Draft,
  type Queue,
  type Ticket,
} from "../../../shared/tickets";
import { addExamples, load, save } from "./store";

export const views = [
  "Active tickets",
  "Closed tickets",
  "All tickets",
] as const;
export type View = (typeof views)[number];
export const groups = ["Category", "Status", "Priority", "None"] as const;
export const sorts = [
  "Recently updated",
  "Oldest update",
  "Priority first",
  "Title",
] as const;
export const code = (ticket: Ticket) => "T-" + ticket.id;

function inView(status: Ticket["status"], view: View) {
  return (
    view === "All tickets" ||
    (view === "Closed tickets") === (status === "Closed")
  );
}

type Section = {
  label: string;
  defaults: Partial<Draft>;
  tickets: Ticket[];
};

// A route can remount while the previous editor's write is still in flight.
let pendingSave: Promise<Ticket> | undefined;

export class TicketQueue {
  private data: typeof Queue.Type | undefined;
  busy = false;
  view: View = "Active tickets";
  category = "";
  status: Draft["status"] | "" = "";
  priority: Draft["priority"] | "" = "";
  search = "";
  group: (typeof groups)[number] = "Category";
  sort: (typeof sorts)[number] = "Recently updated";

  get ready() {
    return this.data !== undefined;
  }
  get local() {
    return this.data?.local ?? false;
  }
  get tickets() {
    return this.data?.tickets ?? [];
  }
  get categories() {
    return Array.from(
      new Set(this.tickets.map((ticket) => ticket.category)),
    ).sort((a, b) => a.localeCompare(b));
  }
  get availableStatuses() {
    return statuses.filter((status) => inView(status, this.view));
  }
  get activeFilters() {
    return [this.category, this.status, this.priority].filter(Boolean).length;
  }
  count(view: View) {
    return this.tickets.filter((ticket) => inView(ticket.status, view)).length;
  }
  clear() {
    this.category = "";
    this.status = "";
    this.priority = "";
    this.search = "";
  }

  private replace(data: typeof Queue.Type) {
    this.data = data;
    if (
      this.category &&
      !data.tickets.some((ticket) => ticket.category === this.category)
    ) {
      this.category = "";
    }
  }

  examples() {
    this.replace({ local: true, tickets: addExamples() });
  }

  async refresh(demo: boolean) {
    this.busy = true;
    try {
      const [write] = await Promise.allSettled([pendingSave]);
      this.replace(await load(demo));
      return write.status === "rejected"
        ? { saveError: write.reason }
        : undefined;
    } finally {
      this.busy = false;
    }
  }

  async commit(draft: Draft, previous?: Ticket) {
    if (!this.data || this.busy || pendingSave)
      throw new Error("Please wait for the current update.");
    this.busy = true;
    try {
      pendingSave = save(this.data.local, draft, previous);
      const saved = await pendingSave;
      this.replace({
        local: this.data.local,
        tickets: [
          saved,
          ...this.tickets.filter((ticket) => ticket.id !== saved.id),
        ],
      });
      if (!previous) {
        this.view =
          saved.status === "Closed" ? "Closed tickets" : "Active tickets";
        this.clear();
      }
      return saved;
    } finally {
      pendingSave = undefined;
      this.busy = false;
    }
  }

  results() {
    const query = this.search.trim().toLowerCase();
    const matches = this.tickets.filter(
      (ticket) =>
        inView(ticket.status, this.view) &&
        (!this.category || this.category === ticket.category) &&
        (!this.status || this.status === ticket.status) &&
        (!this.priority || this.priority === ticket.priority) &&
        (!query ||
          [
            code(ticket),
            ticket.title,
            ticket.description,
            ticket.category,
          ].some((value) => value.toLowerCase().includes(query))),
    );
    matches.sort((a, b) => {
      if (this.sort === "Title") return a.title.localeCompare(b.title);
      if (this.sort === "Priority first" && a.priority !== b.priority)
        return priorities.indexOf(a.priority) - priorities.indexOf(b.priority);
      const recent = b.updated - a.updated || b.id - a.id;
      return this.sort === "Oldest update" ? -recent : recent;
    });

    const sections = new Map<string, Section>();
    for (const ticket of matches) {
      const section = this.sectionFor(ticket);
      const existing = sections.get(section.label);
      if (existing) existing.tickets.push(ticket);
      else sections.set(section.label, { ...section, tickets: [ticket] });
    }
    const order: readonly string[] =
      this.group === "Priority"
        ? priorities
        : this.group === "Status"
          ? statuses
          : [];
    return {
      count: matches.length,
      sections: Array.from(sections.values()).sort(
        (a, b) => order.indexOf(a.label) - order.indexOf(b.label),
      ),
    };
  }

  private sectionFor({ category, status, priority }: Ticket) {
    switch (this.group) {
      case "Category":
        return { label: category, defaults: { category } };
      case "Status":
        return { label: status, defaults: { status } };
      case "Priority":
        return { label: priority, defaults: { priority } };
      case "None":
        return { label: "", defaults: {} };
    }
  }
}
