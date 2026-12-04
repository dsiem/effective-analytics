import { priorities } from "../../../shared/tickets";
import type { TicketQueue } from "./queue";
import { button, el, icon, select } from "./ui";

export function filterControls(
  queue: TicketQueue,
  clear: () => void,
  render: () => void,
) {
  const panel = el("div", "filters");
  let expanded = false;
  const toggle = button(
    "Filter",
    () => {
      expanded = !expanded;
      render();
    },
    "filter",
  );

  function picker<Value extends string>(
    label: string,
    values: readonly Value[],
    current: Value | "",
    change: (value: Value | "") => void,
  ) {
    const input = select<Value | "">(
      label,
      ["", ...values],
      current,
      (value) => {
        change(value);
        render();
        panel
          .querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)
          ?.focus();
      },
    );
    const any = input.options[0];
    if (any) any.text = "Any " + label.toLowerCase();
    return input;
  }

  function update() {
    const active = queue.activeFilters;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.replaceChildren(
      icon("filter"),
      active ? "Filter · " + active : "Filter",
    );
    panel.replaceChildren();
    if (expanded) {
      panel.append(
        picker("Category", queue.categories, queue.category, (value) => {
          queue.category = value;
        }),
        picker("Status", queue.availableStatuses, queue.status, (value) => {
          queue.status = value;
        }),
        picker("Priority", priorities, queue.priority, (value) => {
          queue.priority = value;
        }),
      );
    } else {
      for (const field of ["category", "status", "priority"] as const) {
        if (queue[field])
          panel.append(
            button(
              queue[field],
              () => {
                queue[field] = "";
                render();
              },
              "close",
              "chip",
            ),
          );
      }
    }
    if (active)
      panel.append(button("Clear filters", clear, undefined, "plain"));
  }
  return { toggle, panel, update };
}
