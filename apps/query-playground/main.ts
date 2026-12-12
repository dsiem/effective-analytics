import { examples } from "./examples.js";
import { codeFor, observationFor } from "./snippets.js";
import type {
  Lesson,
  LessonInput,
  PlaygroundRequest,
  PlaygroundResponse,
  ResultRow,
} from "./protocol.js";

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const match = document.querySelector<T>(`#${id}`);
  if (!match) throw new Error(`Missing playground element ${id}`);
  return match;
}

const title = element("lesson-title");
const options = element("options");
const resultPane = element("results");
const observation = element("observation");
const count = element("row-count");
const metadata = element("metadata");
const sql = element("sql");
const inspector = element<HTMLDetailsElement>("inspector");
const previousLink = element<HTMLAnchorElement>("previous");
const nextLink = element<HTMLAnchorElement>("next");
const selectedOptions: Partial<Record<Lesson, number>> = {
  read: 2,
  prepare: 1,
  breakdowns: 1,
};
let worker: Worker | undefined;
let requestId = 0;

function selectedLesson(): Lesson {
  const key = location.hash.slice(1);
  return isLesson(key) ? key : "read";
}

function isLesson(key: string): key is Lesson {
  return Object.hasOwn(examples, key);
}

function selectedInput(lesson: Lesson): LessonInput {
  const { options } = examples[lesson];
  return (options[selectedOptions[lesson] ?? 0] ?? options[0]).input;
}

function showCode(sourceText: string) {
  const code = element("code");
  const parts = sourceText.split(
    /("(?:[^"\\]|\\.)*"|\b(?:const|yield|Q|Provider|Scalar|compute|\d+)\b)/g,
  );
  code.replaceChildren(
    ...parts.map((part, index) => {
      if (index % 2 === 0) return document.createTextNode(part);
      const token = document.createElement("span");
      token.className = part.startsWith('"')
        ? "str"
        : /^(const|yield|\d+)$/.test(part)
          ? "kw"
          : "op";
      token.textContent = part;
      return token;
    }),
  );
}

function drawBreakdowns(rows: readonly ResultRow[]) {
  const charts = document.createElement("div");
  charts.className = "breakdowns";
  const dimensions = new Set(rows.map((row) => row.dimension));
  for (const dimension of dimensions) {
    const group = rows.filter((row) => row.dimension === dimension);
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = dimension
      ? `Orders by ${dimension}`
      : "Orders by shop and channel";
    figure.append(caption);
    const total = group.reduce((sum, row) => sum + Number(row.orders), 0);
    for (const row of group) {
      const line = document.createElement("div");
      const label = dimension
        ? String(row[String(dimension)])
        : `${row.shop} · ${row.channel}`;
      const bar = document.createElement("span");
      bar.style.setProperty(
        "--share",
        `${(100 * Number(row.orders)) / total}%`,
      );
      line.append(label, bar, String(row.orders));
      figure.append(line);
    }
    charts.append(figure);
  }
  resultPane.append(charts);
}

function drawTable(rows: readonly ResultRow[] | null) {
  if (!rows?.length) {
    const message = document.createElement("p");
    message.className = "message";
    message.textContent =
      rows === null
        ? selectedLesson() === "dialects"
          ? "Spark SQL preview only. Switch to PostgreSQL to run this query here."
          : "Choose a limit to execute the plan."
        : "The query returned zero rows.";
    resultPane.replaceChildren(message);
    return;
  }
  const columns = Object.keys(rows[0]!);
  const table = document.createElement("table");
  table.setAttribute("aria-label", "Query result");
  const header = table.createTHead().insertRow();
  for (const name of columns) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = name;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const name of columns) {
      const value = row[name];
      tr.insertCell().textContent =
        typeof value === "bigint" ? `${value}n` : String(value);
    }
  }
  resultPane.replaceChildren(table);
  if (selectedLesson() === "breakdowns") drawBreakdowns(rows);
}

function showFailure(message: string) {
  resultPane.setAttribute("aria-busy", "false");
  count.textContent = "Error";
  const detail = document.createElement("p");
  detail.className = "message";
  detail.textContent = message;
  const retry = document.createElement("button");
  retry.className = "wb-btn";
  retry.textContent = "Retry query";
  retry.onclick = () => {
    worker?.terminate();
    worker = undefined;
    run();
  };
  resultPane.replaceChildren(detail, retry);
  observation.replaceChildren();
  sql.textContent = "The plan is unavailable.";
  metadata.replaceChildren();
}

function showResponse(response: PlaygroundResponse) {
  if (response.id !== requestId) return;
  if ("error" in response) {
    showFailure(response.error);
    return;
  }
  resultPane.setAttribute("aria-busy", "false");
  count.textContent =
    response.rows === null
      ? "Plan ready"
      : `${response.rows.length} ${response.rows.length === 1 ? "row" : "rows"}`;
  drawTable(response.rows);
  const input = selectedInput(selectedLesson());
  observation.textContent = observationFor(input);
  const parts = response.sql.split(
    /(\b(?:SELECT|ORDER BY|GROUP BY|GROUPING SETS|LIMIT|FROM|WHERE|LEFT JOIN|INNER JOIN|HAVING|VALUES|DESC|ASC|UNION|EXCEPT|INTERSECT)\b)/g,
  );
  sql.replaceChildren(
    ...parts.map((part, index) => {
      if (index % 2 === 0) return part;
      const keyword = document.createElement("strong");
      keyword.className = "kw";
      keyword.textContent = part;
      return keyword;
    }),
  );
  metadata.replaceChildren();
  for (const [label, values] of [
    ["Parameters", response.parameters],
    ["Bindings", response.bindings],
    ["Tables", response.sources],
  ] as const) {
    const group = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const value = document.createElement("dd");
    value.textContent = values.join(", ") || "None";
    group.append(term, value);
    metadata.append(group);
  }
}

function run() {
  const input = selectedInput(selectedLesson());
  const request: PlaygroundRequest = {
    ...input,
    id: ++requestId,
  };
  showCode(codeFor(input));
  const planOnly =
    (input.lesson === "plan" && input.limit === null) ||
    (input.lesson === "dialects" && input.dialect === "spark");
  count.textContent = !worker
    ? "Loading…"
    : planOnly
      ? "Planning…"
      : "Running…";
  resultPane.setAttribute("aria-busy", "true");
  resultPane.replaceChildren();
  observation.replaceChildren();
  metadata.replaceChildren();
  sql.textContent = "Planning query…";
  try {
    if (!worker) {
      worker = new Worker(new URL("./query.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({ data }: MessageEvent<PlaygroundResponse>) =>
        showResponse(data);
      worker.onerror = (error) => {
        error.preventDefault();
        worker?.terminate();
        worker = undefined;
        showFailure(error.message || "The database worker could not start.");
      };
      worker.onmessageerror = () =>
        showFailure("The browser could not read the worker response.");
    }
    worker.postMessage(request);
  } catch (error) {
    showFailure(String(error));
  }
}

const lessonToggle = element("lesson-toggle");
const navigation = element("lessons");
const order = Object.keys(examples).filter(isLesson);
let group = "";
const lessonLinks = order.map((key) => {
  const example = examples[key];
  if (group !== example.group) {
    group = example.group;
    const heading = document.createElement("h2");
    heading.className = "wb-sidebar-section-label";
    heading.textContent = group;
    navigation.append(heading);
  }
  const link = document.createElement("a");
  link.href = `#${key}`;
  link.className = "wb-nav-link";
  const icon = document.createElement("span");
  icon.className = "wb-nav-icon";
  icon.ariaHidden = "true";
  icon.textContent = example.icon;
  link.append(icon, example.title);
  navigation.append(link);
  return link;
});
lessonToggle.onclick = () => {
  lessonToggle.ariaExpanded = String(lessonToggle.ariaExpanded !== "true");
};

function drawLesson() {
  const lesson = selectedLesson();
  const info = examples[lesson];
  document.title = `${info.title} · Effective Query playground`;
  title.textContent = info.title;
  element("intro").textContent = info.intro;
  element("control-label").textContent = info.control;
  lessonToggle.ariaExpanded = "false";
  for (const [index, link] of lessonLinks.entries()) {
    if (link.hash === `#${lesson}`) {
      link.setAttribute("aria-current", "page");
      if (lessonToggle.offsetWidth === 0)
        link.scrollIntoView({ block: "nearest" });
      drawPager(index);
      element("position").textContent = `${index + 1} of ${lessonLinks.length}`;
    } else link.removeAttribute("aria-current");
  }
  const selection = selectedOptions[lesson] ?? 0;
  options.replaceChildren(
    ...info.options.map(({ label: name }, index) => {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "lesson-control";
      radio.checked = index === selection;
      radio.value = String(index);
      radio.onchange = () => {
        selectedOptions[lesson] = index;
        run();
      };
      const text = document.createElement("span");
      text.className = "wb-segment";
      text.textContent = name;
      label.append(radio, text);
      return label;
    }),
  );
  inspector.open = [
    "sql",
    "plan",
    "dialects",
    "prepare",
    "breakdowns",
  ].includes(lesson);
  run();
}

function drawPager(index: number) {
  const previous = order[index - 1];
  previousLink.hidden = !previous;
  if (previous) {
    previousLink.href = `#${previous}`;
    previousLink.ariaLabel = `Previous example · ${examples[previous].title}`;
    element("previous-title").textContent = examples[previous].title;
  }

  const next = order[index + 1];
  const destination = next ?? "read";
  const nextTitle = examples[destination].title;
  nextLink.href = `#${destination}`;
  nextLink.ariaLabel = `${next ? "Next example" : "Start again"} · ${nextTitle}`;
  element("next-title").textContent = next ? nextTitle : "Start again";
}

window.addEventListener("hashchange", () => {
  drawLesson();
  title.focus();
});
drawLesson();
