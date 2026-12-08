import type { H, Child } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/workbench-ui/workspace-frame";
import { severities, type Severity } from "./domain";

export function severityBadge<M>(h: H<M>, value: Severity) {
  return h.span.class("iw-sev", "iw-" + value).children(
    h.span
      .class("iw-bars")
      .attr("aria-hidden", "true")
      .children(
        [0, 1, 2, 3].map((n) =>
          h.span.class(n < 4 - severities.indexOf(value) && "on"),
        ),
      ),
    value,
  );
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
export function select<M>(
  h: H<M>,
  label: string,
  value: string,
  choices: readonly (readonly [string, string])[],
  change: (v: string) => M,
) {
  return h.select
    .class("wb-input")
    .attr("aria-label", label)
    .value(value)
    .on("change", (e) => change(e.value))
    .children(
      choices.map(([id, text]) => h.option.attr("value", id).children(text)),
    );
}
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
