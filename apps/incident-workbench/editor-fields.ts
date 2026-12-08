import type { Html } from "effect/ui/html";
import { field, menuField, select as dropdown } from "./ui";

export function editorFields<M>(h: Html.H<M>) {
  const input = (
    label: string,
    value: string,
    change: (value: string) => M,
    numeric = false,
  ) =>
    field(
      h,
      label,
      h.input
        .class("wb-input")
        .attr("type", numeric ? "number" : "text")
        .attr("step", numeric ? "any" : undefined)
        .attr("min", numeric ? "0" : undefined)
        .value(value)
        .on("input", (e) => change(e.value)),
    );
  function select<T extends string>(
    label: string,
    choices: readonly T[],
    selected: T,
    change: (value: T) => M,
    display: (value: T) => string = (value) => value,
  ) {
    return menuField(
      h,
      label,
      dropdown(
        h,
        label,
        selected,
        choices.map((value) => [value, display(value)] as const),
        (value) => change(choices.find((item) => item === value) ?? selected),
      ),
    );
  }

  return { input, select };
}
