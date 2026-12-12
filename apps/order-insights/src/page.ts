import { readFileSync } from "node:fs";
import { summarize } from "./summary.js";
import { bounds, statuses, type Filters, type Row } from "./report.js";

const style = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const labels = new Map([
  ["1-URGENT", "Urgent"],
  ["2-HIGH", "High"],
  ["3-MEDIUM", "Medium"],
  ["4-NOT SPECIFIED", "Unspecified"],
  ["5-LOW", "Low"],
]);

export interface Source {
  readonly engine: "DuckDB" | "Databricks SQL";
  readonly table: string;
}

type Result =
  | { readonly rows: readonly Row[]; readonly readAt: number }
  | { readonly error: string; readonly field?: keyof Filters | undefined }
  | { readonly landing: true };
const format = (n: bigint) => n.toLocaleString("en-US");
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function results(filters: Filters, data: Result, source: Source) {
  if ("landing" in data)
    return "<p>Apply filters to run this report. Your SQL warehouse may start.</p>";
  if ("error" in data)
    return `<p id="error" role="alert">${escape(data.error)}</p>`;
  const { priorities, totals, columns, total, max, showTotal } = summarize(
    data.rows,
    filters.status,
  );
  const cells = (counts: Map<string, bigint>) =>
    columns
      .map(([key]) => `<td>${format(counts.get(key) ?? 0n)}</td>`)
      .join("");
  const body = priorities
    .map(([priority, { size, counts }]) => {
      const bar = columns
        .map(([key]) => {
          const width = (100 * Number(counts.get(key) ?? 0n)) / Number(max);
          return `<i class="${key}" style="width:${width}%"></i>`;
        })
        .join("");
      return `<tr><th scope="row">${escape(priority === null ? "Missing" : (labels.get(priority) ?? (priority || "Blank")))}</th>
      <td class="bar" aria-hidden="true"><div>${bar}</div></td>
      ${cells(counts)}${showTotal ? `<td><strong>${format(size)}</strong></td>` : ""}</tr>`;
    })
    .join("");

  const link = (status: string, label: string) => {
    const query = new URLSearchParams({ ...filters, status });
    return `<a href="/?${escape(query.toString())}">${label}</a>`;
  };
  const time = new Date(data.readAt).toISOString();
  const heading = `<div class="summary"><h2><b>${format(total)}</b> ${total === 1n ? "order" : "orders"}</h2>
    ${showTotal ? "" : link("all", "All statuses")}
    <time datetime="${time}">Read at ${time.slice(11, 19)} UTC</time></div>`;
  if (!total)
    return (
      heading +
      (source.engine === "DuckDB"
        ? '<p>No matching orders. <a href="/">Show all demo orders from 1995</a>.</p>'
        : "<p>No matching orders. Try a different date range or reset the filters.</p>")
    );
  return `${heading}
  <div class="scroll"><table aria-label="Orders by priority and status"><thead><tr>
    <th scope="col">Priority</th><th class="bar" aria-hidden="true"></th>
    ${columns.map(([key, title]) => `<th scope="col"><i class="${key}"></i>${showTotal && key !== "other" ? link(key, title) : title}</th>`).join("")}
    ${showTotal ? '<th scope="col">Total</th>' : ""}</tr></thead>
  <tbody>${body}</tbody>
  <tfoot><tr><th scope="row">All priorities</th><td class="bar" aria-hidden="true"></td>${cells(totals)}${showTotal ? `<td>${format(total)}</td>` : ""}</tr></tfoot>
  </table></div>`;
}

export function page(filters: Filters, source: Source, data: Result) {
  const feedback = (field: keyof Filters) =>
    "error" in data && data.field === field
      ? ' aria-invalid="true" aria-describedby="error"'
      : "";
  const limits = `min="${bounds.min}" max="${bounds.max}"`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orders by priority · Order insights</title><link rel="icon" href="data:,">
<style>${style}</style></head>
<body><header><svg width="34" height="34" viewBox="0 0 20 20" aria-hidden="true"><path stroke="#bcead3" stroke-width="4" d="M3 19V11M10 19V6M17 19V1"/></svg>
Order insights<small>${source.engine} · ${source.engine === "DuckDB" ? "Demo data" : escape(source.table)}</small></header>
<main><h1>Orders by priority</h1>
<p>Compare fulfillment status across priorities. Choose up to ${bounds.days} days, including both dates.</p>
<form action="/" method="get">
<label>From<input type="date" name="from" ${limits}${feedback("from")} required value="${filters.from}"></label>
<label>Through<input type="date" name="to" ${limits}${feedback("to")} required value="${filters.to}"></label>
<label>Status<select name="status"${feedback("status")}>${Object.entries({
    all: "All statuses",
    ...statuses,
  })
    .map(
      ([key, title]) =>
        `<option value="${key}"${filters.status === key ? " selected" : ""}>${title}</option>`,
    )
    .join("")}</select></label>
<button>Apply filters</button><a href="/">Reset</a></form>
<article>${results(filters, data, source)}</article>
<footer>Source · ${escape(source.table)}${source.engine === "DuckDB" ? " in 1995" : " · Results reused for up to one minute"}</footer>
</main></body></html>`;
}
