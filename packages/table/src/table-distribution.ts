import type { H } from "@effective-analytics/ui-controls";
import { BigDecimal, Option } from "effect";
import type { TableField } from "./table-controls.js";

export function compareNumbers(a: string, b: string) {
  const delta = Number(a) - Number(b);
  if (delta || a === b) return delta;
  // Preserve SQL decimal and integer precision when two values round to the same double.
  const left = BigDecimal.fromString(a),
    right = BigDecimal.fromString(b);
  return Option.isSome(left) && Option.isSome(right)
    ? BigDecimal.Order(left.value, right.value)
    : 0;
}
export function formatValue(field: TableField, value: string) {
  return field.unit === "$"
    ? "$" + value
    : field.unit
      ? value + " " + field.unit
      : value;
}

type Bin = { low: string; high: string; count: number };
export function distribution(field: TableField) {
  const date = field.kind === "date";
  const compare = date
    ? (a: string, b: string) => a.localeCompare(b)
    : compareNumbers;
  const scale = date ? Date.parse : Number;
  const values: string[] = [];
  let low = "",
    high = "";
  for (const raw of field.values) {
    if (!raw) continue;
    const value = date ? raw.slice(0, 10) : raw;
    if (!low || compare(value, low) < 0) low = value;
    if (!high || compare(value, high) > 0) high = value;
    values.push(value);
  }
  const span = scale(high) - scale(low);
  const bins = Array.from(
    { length: span > 0 && Number.isFinite(span) ? 10 : 1 },
    (): Bin => ({ low: "", high: "", count: 0 }),
  );
  for (const value of values) {
    const i =
      bins.length === 1
        ? 0
        : Math.min(
            bins.length - 1,
            Math.floor(((scale(value) - scale(low)) / span) * bins.length),
          );
    const bin = bins[i]!;
    if (!bin.count || compare(value, bin.low) < 0) bin.low = value;
    if (!bin.count || compare(value, bin.high) > 0) bin.high = value;
    bin.count++;
  }
  return { low, high, bins };
}

export function rangePicker<M>(
  h: H<M>,
  field: TableField,
  selected: readonly string[],
  pick: (values: string[]) => M,
) {
  const { low, high, bins } = distribution(field);
  const peak = Math.max(...bins.map((b) => b.count));
  const format = (v: string) => formatValue(field, v);
  if (!peak) return h.small.children("No loaded values for this column.");
  if (low === high)
    return h.small.children(
      "Only loaded value ",
      h.button
        .attr("type", "button")
        .class("wb-btn wb-btn-small wb-btn-outline")
        .on("click", pick([low]))
        .children(format(low)),
    );
  if (bins.length === 1)
    return h.small.children(
      "Loaded range · " + format(low) + " to " + format(high),
    );
  return h.div.class("wb-tq-distribution").children(
    h.small.children("Choose a bar to set the filter"),
    h.div.class("wb-tq-bars").children(
      bins.map((b) => {
        if (!b.count) return h.span;
        const single = b.low === b.high;
        const bounds = single ? [b.low] : [b.low, b.high];
        const active =
          bounds.length === selected.length &&
          bounds.every((v, i) => selected[i] === v);
        const label =
          (single ? format(b.low) : format(b.low) + " to " + format(b.high)) +
          " · " +
          b.count.toLocaleString() +
          (b.count === 1 ? " row" : " rows");
        return h.button
          .attr("type", "button")
          .attr("title", label)
          .attr("aria-label", label)
          .attr("aria-current", active ? "true" : undefined)
          .on("click", pick(bounds))
          .children(
            h.span.style({ height: Math.max(6, (100 * b.count) / peak) + "%" }),
          );
      }),
    ),
    h.small.children(format(low), h.span.children(format(high))),
  );
}
