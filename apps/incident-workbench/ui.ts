import type { View } from "effect/ui";
import type { H, Child } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
import type { ButtonOptions } from "@dsiem/workbench-ui/workspace-frame";
import { severities, type Severity } from "./domain";

export function severityBars<M>(h: H<M>, value: Severity) {
  return h.span
    .class("iw-bars", "iw-" + value)
    .attr("aria-hidden", "true")
    .children(
      [0, 1, 2, 3].map((n) =>
        h.span.class(n < 4 - severities.indexOf(value) && "on"),
      ),
    );
}
export function severityBadge<M>(h: H<M>, value: Severity) {
  return h.span
    .class("iw-sev", "iw-" + value)
    .children(severityBars(h, value), value);
}
export function ownerBadge<M>(h: H<M>, value: string) {
  const agent = value.endsWith("Agent");
  return h.span.class("iw-owner").children(
    h.span
      .class("iw-avatar", agent && "agent", !value && "empty")
      .attr("aria-hidden", "true")
      .children(
        agent
          ? icon(h, "sparkles")
          : value
            ? value
                .split(/\s+/)
                .slice(0, 2)
                .map((s) => s[0])
                .join("")
            : icon(h, "users"),
      ),
    value || "Unassigned",
  );
}
export { selectOptions as select } from "@dsiem/ui-controls";
export const menuField = <M>(h: H<M>, label: string, control: Child<M>) =>
  h.div
    .class("wb-field")
    .children(h.span.class("wb-field-label").children(label), control);
export const options = (values: readonly string[]) =>
  values.map((v) => [v, v] as const);
export const field = <M>(h: H<M>, label: string, control: Child<M>) =>
  h.label
    .class("wb-field")
    .children(h.span.class("wb-field-label").children(label), control);
export const date = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
export function age(at: number, now: number) {
  const min = Math.floor((now - at) / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return min + "m ago";
  if (min < 1440) return Math.floor(min / 60) + "h ago";
  return Math.floor(min / 1440) + "d ago";
}

export function searchField<M>(
  h: H<M>,
  options: {
    label: string;
    placeholder: string;
    value: string;
    onInput: (value: string) => M;
  },
) {
  return h.span.class("iw-search").children(
    icon(h, "search"),
    h.input
      .class("wb-input")
      .attrs({
        type: "search",
        "aria-label": options.label,
        placeholder: options.placeholder,
      })
      .value(options.value)
      .on("input", (event) => options.onInput(event.value)),
  );
}

export function buttonLink<M>(
  h: H<M>,
  options: Pick<ButtonOptions<M>, "label" | "variant"> & {
    href: string;
  },
) {
  return h.a
    .class(
      "wb-btn",
      "wb-btn-" + (options.variant ?? "outline"),
      "wb-btn-default",
    )
    .attr("href", options.href)
    .children(options.label);
}

export function statusFilters<M>(
  h: H<M>,
  label: string,
  filters: readonly {
    label: Child<M>;
    count: number;
    selected: boolean;
    onClick: M;
  }[],
) {
  return h.div
    .class("iw-section-nav")
    .attrs({ role: "group", "aria-label": label })
    .children(
      filters.map((filter) =>
        h.button
          .class("iw-section-link")
          .attrs({
            type: "button",
            "aria-pressed": filter.selected ? "true" : "false",
          })
          .on("click", filter.onClick)
          .children(filter.label, navCount(h, filter.count)),
      ),
    );
}

export function navCount<M>(h: H<M>, count: number) {
  return h.span.class("iw-section-count").children(String(count));
}

export function emptyResults<M>(
  h: H<M>,
  heading: string,
  ...content: View.Children<M, never>
) {
  return h.div.class("iw-empty").children(h.h2.children(heading), content);
}
