import { Schema } from "effect";
import { Draft, Queue, Ticket } from "../../../shared/tickets";

const key = "workbench.tickets.v1";
const conflict =
  "This ticket changed elsewhere. Refresh the queue and reopen it to see the latest version.";
const readLocal = () =>
  Schema.decodeUnknownSync(Schema.Array(Ticket))(
    JSON.parse(localStorage.getItem(key) ?? "[]"),
  );
export function addExamples() {
  const examples: [
    string,
    string,
    Draft["priority"],
    Draft["status"],
    number,
    string,
  ][] = [
    [
      "Checkout stalls on mobile",
      "Bugs",
      "Urgent",
      "Open",
      7,
      "The payment screen stops responding after tapping Continue on a small screen.",
    ],
    [
      "Export drops the last column",
      "Bugs",
      "High",
      "In progress",
      42,
      "Compare the downloaded CSV with the visible table.",
    ],
    [
      "Invite email arrives twice",
      "Bugs",
      "Medium",
      "Waiting",
      180,
      "Waiting for a second example from support.",
    ],
    [
      "Add saved searches",
      "Feature requests",
      "High",
      "In progress",
      26,
      "Let people return to a frequent search from the sidebar.",
    ],
    [
      "Include notes in PDF exports",
      "Feature requests",
      "Medium",
      "Open",
      220,
      "Include an option to print the notes below each report.",
    ],
    [
      "Support a compact list view",
      "Feature requests",
      "Low",
      "Open",
      1440,
      "Show more results on smaller laptop screens.",
    ],
    [
      "Update the onboarding guide",
      "Documentation",
      "Medium",
      "Open",
      80,
      "Replace the screenshots and check the setup steps.",
    ],
    [
      "Document billing permissions",
      "Documentation",
      "Low",
      "Waiting",
      2880,
      "Confirm which roles can view invoices.",
    ],
    [
      "Restore missing invoice totals",
      "Bugs",
      "High",
      "Closed",
      4320,
      "Totals now appear on every invoice.",
    ],
  ];
  if (localStorage.getItem(key) !== null) return readLocal();
  localStorage.setItem(
    key,
    JSON.stringify(
      examples.map(
        ([title, category, priority, status, minutes, description], i) => ({
          title,
          category,
          priority,
          status,
          description,
          id: examples.length - i,
          version: 1,
          updated: Date.now() - minutes * 60000,
        }),
      ),
    ),
  );
  return readLocal();
}
export async function load(demo: boolean): Promise<typeof Queue.Type> {
  if (demo) return { local: true, standalone: false, tickets: addExamples() };
  const response = await request();
  const queue = Schema.decodeUnknownSync(Queue)(await response.json());
  return queue.local ? { ...queue, tickets: readLocal() } : queue;
}
async function request(init?: RequestInit) {
  const response = await fetch("/api/tickets", { cache: "no-store", ...init });
  if (response.status === 409) throw new Error(conflict);
  if (!response.ok)
    throw new Error(
      "The shared queue is unavailable. Check the connection and Lakebase setup, then try again.",
    );
  return response;
}
export async function save(
  local: boolean,
  fields: Draft,
  previous?: Ticket,
): Promise<Ticket> {
  const draft = Schema.decodeUnknownSync(Draft)(fields);
  if (!local) {
    const response = await request({
      method: previous ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        previous
          ? { ...draft, id: previous.id, version: previous.version }
          : draft,
      ),
    });
    return Schema.decodeUnknownSync(Ticket)(await response.json());
  }
  const write = () => {
    const tickets = readLocal();
    if (
      previous &&
      tickets.find((t) => t.id === previous.id)?.version !== previous.version
    )
      throw new Error(conflict);
    const ticket = {
      ...draft,
      id: previous?.id ?? tickets.reduce((n, t) => Math.max(n, t.id), 0) + 1,
      version: (previous?.version ?? 0) + 1,
      updated: Date.now(),
    };
    localStorage.setItem(
      key,
      JSON.stringify([ticket, ...tickets.filter((t) => t.id !== ticket.id)]),
    );
    return ticket;
  };
  return navigator.locks ? navigator.locks.request(key, write) : write();
}
