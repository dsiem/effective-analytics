const paths = {
  logo: "M3 7 12 2l9 5-9 5z M3 12l9 5 9-5 M3 17l9 5 9-5",
  inbox: "M3 13 6 4h12l3 9v7H3z M3 13h5l2 3h4l2-3h5",
  closed: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9 M8 12l3 3 5-6",
  all: "M5 4h14v12H5z M2 8v12h14 M9 8h6 M9 12h4",
  plus: "M12 5v14M5 12h14",
  close: "m6 6 12 12M18 6 6 18",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0 M15 15l6 6",
  filter: "M3 6h18M6 12h12M9 18h6",
  sort: "M4 6h10M4 11h7M4 16h4 M17 5v15m-4-4 4 4 4-4",
  group: "M3 5h7l2 3h9v11H3z",
  down: "m7 10 5 5 5-5",
  right: "m10 7 5 5-5 5",
  back: "M5 12h15M11 6l-6 6 6 6",
  menu: "M3 6h18M3 12h18M3 18h18",
  refresh: "M20 9a8 8 0 1 0 0 6M20 4v5h-5",
  device: "M4 4h16v12H4z M2 20h20",
  cloud: "M6 18a4 4 0 0 1-.5-8 6.5 6.5 0 0 1 13 1A3.5 3.5 0 0 1 18 18Z",
  ticket: "M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M15 6v2m0 3v2m0 3v2",
};
export type Icon = keyof typeof paths;
export function icon(name: Icon) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  ...children: (Node | string)[]
) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children);
  return node;
}
export function button(
  label: string,
  action: () => void,
  symbol?: Icon,
  cls = "",
) {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = action;
  if (symbol) b.prepend(icon(symbol));
  return b;
}
export function tool(label: string, action: () => void, symbol: Icon) {
  const b = button("", action, symbol, "tool");
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}
export function select(
  label: string,
  values: readonly string[],
  current: string,
  change?: (value: string) => void,
) {
  const s = el("select");
  s.setAttribute("aria-label", label);
  for (const v of values) s.add(new Option(v, v, false, v === current));
  if (change) s.onchange = () => change(s.value);
  return s;
}
export function dot(category: string) {
  const colors = [
    "#9172ed",
    "#20a39a",
    "#ec9960",
    "#5799ea",
    "#db709a",
    "#a49c48",
  ];
  const index = ["Bugs", "Feature requests", "Documentation"].indexOf(category);
  const d = el("span", "dot");
  d.style.backgroundColor =
    colors[
      index < 0
        ? Array.from(category).reduce((n, c) => n + c.charCodeAt(0), 0) %
          colors.length
        : index
    ] ?? "gray";
  return d;
}
