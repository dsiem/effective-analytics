import type { H } from "@dsiem/workbench-ui";
import { owners, responders, type Incident } from "./domain";
import { options } from "./ui";
import { searchSelect } from "./search-picker";

export function assignee<M>(
  h: H<M>,
  incidents: readonly Incident[],
  label: string,
  value: string,
  change: (value: string) => M,
  {
    fallback,
    disabled = false,
  }: {
    fallback?: "All assignees" | "Keep current" | undefined;
    disabled?: boolean;
  } = {},
) {
  const names = new Set([...owners, ...incidents.map((i) => i.owner), value]);
  names.delete("");
  names.delete("*");
  return searchSelect(
    h,
    label,
    value,
    [
      ...(fallback ? [["*", fallback] as const] : []),
      ["", "Unassigned"],
      ...options(Array.from(names).sort((a, b) => a.localeCompare(b))),
    ],
    change,
    { search: "assignees", disabled },
  );
}
export function responder<M>(
  h: H<M>,
  value: string,
  change: (value: string) => M,
) {
  return searchSelect(h, "Demo responder", value, options(responders), change, {
    search: "responders",
  });
}
