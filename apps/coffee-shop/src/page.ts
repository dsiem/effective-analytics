import { days, type Filters, type Row } from "./report.js";

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "EUR",
});
const money = (cents: number) => currency.format(cents / 100);
const weekday = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});
const icon = (path: string) =>
  `<svg class="example-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;

function metric(label: string, value: string, path: string) {
  return `<div class="wb-card wb-metric">
    <div class="wb-metric-heading"><span class="wb-metric-label">${label}</span>
    <span class="wb-metric-icon">${icon(path)}</span></div>
    <p class="wb-metric-value">${value}</p></div>`;
}

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const serverLink = (date: Filters["day"], drink: string) =>
  `/?day=${date}&product=${encodeURIComponent(drink)}`;

export function page(
  { day, product }: Filters,
  rows: readonly Row[],
  links = {
    sales: serverLink,
    css: "/style.css",
    examples: "https://dsiem.github.io/effective-analytics/",
  },
) {
  const link = (date: Filters["day"], drink: string) =>
    escapeHtml(links.sales(date, drink));
  const totals = new Map<string, number>();
  let revenue = 0;
  for (const sale of rows) {
    revenue += sale.cents;
    totals.set(sale.product, (totals.get(sale.product) ?? 0) + sale.cents);
  }
  const ranked = [...totals].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const peak = ranked[0]?.[1] ?? 0;
  const receipts = rows
    .filter((row) => product === "All" || row.product === product)
    .sort((a, b) => b.time.localeCompare(a.time));

  const subtotal = receipts.reduce((sum, row) => sum + row.cents, 0);

  return `<!doctype html>
<html lang="en" data-analytics-ui><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coffee Shop · Effective Analytics</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="${escapeHtml(links.css)}"></head>
<body><div class="wb-workspace"><div class="wb-workspace-main">
<header class="wb-workspace-header">
<span class="wb-workspace-page-icon">${icon("M3 9h15v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM18 10h1a3 3 0 0 1 0 6h-1M6 3v2m4-2v2m4-2v2")}</span>
<a href="${escapeHtml(links.examples)}">Examples</a>
<span class="separator">›</span><strong>Coffee Shop</strong>
</header>
<main class="wb-workspace-content">
<div class="wb-page-title"><div><h1>Daily sales</h1>
<p class="wb-page-description">December 7–13, 2026</p></div>
<nav aria-label="Sales day" class="wb-segments">${days
    .map(
      (date) =>
        `<a class="wb-segment" aria-current="${date === day ? "date" : "false"}" href="${link(date, product)}">${weekday.format(new Date(date))}</a>`,
    )
    .join("")}</nav></div>
<section class="wb-metrics" aria-label="Daily totals">
${metric("Revenue", money(revenue), "M20 5a9 9 0 1 0 0 14M3 10h12M3 14h10")}
${metric("Orders", String(rows.length), "M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zM9 10h6M9 14h4")}
${metric("Average order", rows.length ? money(revenue / rows.length) : "—", "M2 12h5l3-9 4 18 3-9h5")}
</section>
<div class="panels">
<section class="wb-card chart"><h2>Revenue by product</h2>
<p>Choose a drink to see its transactions.</p>
${ranked
  .map(
    ([drink, cents]) =>
      `<a class="bar" href="${link(day, drink)}#transactions" aria-current="${product === drink}">
  <span>${escapeHtml(drink)}</span><strong>${money(cents)}</strong>
  <i><b style="width:${peak > 0 ? Math.max(0, (100 * cents) / peak) : 0}%"></b></i></a>`,
  )
  .join("")}
</section>
<section id="transactions" class="wb-card receipts"><div class="heading"><h2>Transactions</h2>
${product === "All" ? "" : `<a href="${link(day, "All")}">Show all</a>`}</div>
<p>${product === "All" ? "All drinks" : escapeHtml(product)} · ${receipts.length} ${receipts.length === 1 ? "order" : "orders"} · ${money(subtotal)}</p>
<div class="scroll" tabindex="0" role="region" aria-label="Transactions">
<table><thead><tr><th>Time</th><th>Product</th><th>Amount</th></tr></thead>
<tbody>${receipts.map((row) => `<tr><td>${escapeHtml(row.time)}</td><td>${escapeHtml(row.product)}</td><td>${money(row.cents)}</td></tr>`).join("")}</tbody>
</table></div></section>
</div></main></div></div></body></html>`;
}
