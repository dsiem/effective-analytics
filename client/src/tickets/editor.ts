import {
  Draft,
  priorities,
  statuses,
  type Ticket,
} from "../../../shared/tickets";
import { button, el, select, tool } from "./ui";

export function edit(
  host: HTMLElement,
  categories: string[],
  previous: Ticket | undefined,
  defaults: Partial<Draft>,
  commit: (draft: Draft) => Promise<void>,
) {
  const dialog = el("dialog", "editor");
  dialog.setAttribute("aria-labelledby", "editor-title");
  const heading = el(
    "h2",
    "",
    previous ? `Ticket T-${previous.id}` : "New ticket",
  );
  heading.id = "editor-title";
  const title = el("input");
  title.required = true;
  title.maxLength = 160;
  title.placeholder = "What needs attention?";
  title.value = previous?.title ?? "";
  title.autofocus = true;
  const description = el("textarea");
  description.maxLength = 8000;
  description.rows = 5;
  description.placeholder = "Add context, next steps, or a resolution…";
  description.value = previous?.description ?? "";
  const choices = el("datalist");
  choices.id = "categories";
  for (const name of categories) choices.append(new Option(name, name));
  const group = el("input");
  group.setAttribute("list", choices.id);
  group.maxLength = 48;
  group.placeholder = "Choose or type a category";
  group.value = previous?.category ?? defaults.category ?? "";
  const priority = select(
    "Priority",
    priorities,
    previous?.priority ?? defaults.priority ?? "Medium",
  );
  const status = select(
    "Status",
    statuses,
    previous?.status ?? defaults.status ?? "Open",
  );
  const error = el("p", "error");
  error.role = "alert";
  const submit = button(
    previous ? "Save changes" : "Create ticket",
    () => {},
    undefined,
    "primary",
  );
  submit.type = "submit";
  const cancel = () => dialog.close();
  const actions = el("footer");
  const next = previous?.status === "Closed" ? "Open" : "Closed";
  const transition = button(
    next === "Open" ? "Reopen ticket" : "Close ticket",
    () => {},
    next === "Open" ? "inbox" : "closed",
    "transition",
  );
  transition.type = "submit";
  actions.append(button("Cancel", cancel), submit);
  if (previous) actions.append(transition);
  const fields = el(
    "fieldset",
    "",
    el("header", "", heading, tool("Dismiss", cancel, "close")),
    el("label", "", "Title", title),
    el("label", "", "Description", description),
    el(
      "label",
      "",
      "Category",
      group,
      choices,
      el("small", "", "Type a new category or leave blank for General."),
    ),
    el(
      "div",
      "pair",
      el("label", "", "Priority", priority),
      el("label", "", "Status", status),
    ),
    error,
    actions,
  );
  const form = el("form", "", fields);
  dialog.oncancel = (e) => {
    if (fields.disabled) e.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!title.value.trim()) {
      error.textContent = "Enter a ticket title.";
      title.focus();
      return;
    }
    fields.disabled = true;
    error.textContent = "";
    const name = group.value.trim();
    try {
      await commit(
        Draft.make({
          title: title.value.trim(),
          description: description.value.trim(),
          category:
            categories.find((c) => c.toLowerCase() === name.toLowerCase()) ??
            (name || "General"),
          priority: priorities.find((p) => p === priority.value) ?? "Medium",
          status:
            e.submitter === transition
              ? next
              : (statuses.find((s) => s === status.value) ?? "Open"),
        }),
      );
      dialog.close();
    } catch (reason) {
      error.textContent =
        reason instanceof Error
          ? reason.message
          : "Could not save this ticket.";
    } finally {
      fields.disabled = false;
    }
  };
  dialog.append(form);
  host.append(dialog);
  dialog.showModal();
  return dialog;
}
