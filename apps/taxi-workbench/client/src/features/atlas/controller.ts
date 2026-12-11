import { segmentedControlClasses } from "@effective-analytics/workbench-ui";
import { readPalette } from "./palette";
import { byId, modes, origins, routes, time, type Mode } from "./data";
import { paint } from "./paint";
import "./style.css";

export function mountAtlas(host: HTMLElement) {
  host.innerHTML = `
    <div class="wb-panel-header">
      <div class="${segmentedControlClasses.group}" role="radiogroup" aria-label="Perspective"></div>
      <div class="atlas-fields">
        <label>From <select class="wb-input"></select></label>
        <label>To <select class="wb-input"></select></label>
      </div>
    </div>
    <canvas role="img"></canvas>
    <div class="atlas-time">
      <button class="wb-btn" type="button">Play</button>
      <label for="atlas-time"></label>
      <input id="atlas-time" aria-label="Time of day" type="range" min="0" max="7" value="5">
    </div>
    <div class="wb-panel-footer">
      <output></output>
      <div class="atlas-legend"><span>More pickups</span><span>More drop-offs</span></div>
      <p></p>
    </div>`;
  const group = host.querySelector("[role=radiogroup]")!;
  const legend = host.querySelector<HTMLElement>(".atlas-legend")!;
  const [from, to] = host.querySelectorAll("select");
  if (!from || !to) throw new Error("Missing atlas controls");
  const canvas = host.querySelector("canvas")!;
  const slider = host.querySelector("input")!;
  const play = host.querySelector("button")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let mode: Mode = "Taxi tides",
    timer = 0,
    frame = 0;
  for (const name of modes) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "atlas-perspective";
    radio.checked = name === mode;
    radio.onchange = () => {
      mode = name;
      refresh();
    };
    const caption = document.createElement("span");
    caption.className = segmentedControlClasses.option;
    caption.textContent = name;
    label.append(radio, caption);
    group.append(label);
  }
  for (const id of origins) from.add(new Option(byId.get(id)!.n, String(id)));
  function destinations(origin: HTMLSelectElement, list: HTMLSelectElement) {
    const previous = +list.value;
    const ids = new Set(
      routes.filter((r) => r[0] === +origin.value).map((r) => r[1]),
    );
    list.replaceChildren();
    for (const id of [...ids].sort((a, b) =>
      byId.get(a)!.n.localeCompare(byId.get(b)!.n),
    ))
      list.add(new Option(byId.get(id)!.n, String(id)));
    list.value = String(
      ids.has(previous) ? previous : ids.has(132) ? 132 : 161,
    );
  }
  let previous = 5;
  function refresh() {
    cancelAnimationFrame(frame);
    const period = +slider.value;
    const origin = byId.get(+from!.value)!;
    const destination = byId.get(+to!.value)!;
    const links = routes.filter((r) => r[0] === origin.i && r[2] === period);
    const trip = links.find((r) => r[1] === destination.i);
    const gap = origin.d[period]!;
    const tides = mode === "Taxi tides";
    legend.hidden = !tides;
    to!.parentElement!.hidden = tides;
    const interval = time(period) + "–" + time(period + 1);
    slider.setAttribute("aria-valuetext", interval);
    host.querySelector(".atlas-time label")!.textContent =
      (tides ? "Local time " : "Pickup time ") + interval;
    const description = tides
      ? "Height shows the average hourly difference."
      : mode === "Elastic city"
        ? "Distance from the center shows median ride time. Zone outlines are approximate."
        : "Denser streams show busier routes. The bold arc marks your selection.";
    const detail = tides
      ? origin.n +
        " · " +
        (gap === 0
          ? "Balanced"
          : Math.abs(gap) +
            " more " +
            (gap > 0 ? "pickups" : "drop-offs") +
            " per hour")
      : `${origin.n} → ${destination.n} · ${trip ? trip[3] + " min median · " + trip[4].toLocaleString("en-US") + " trips" : "Fewer than 30 trips"}`;
    host.querySelector("p")!.textContent =
      description + (tides ? "" : " Only routes with 30+ trips are shown.");
    host.querySelector("output")!.textContent = detail;
    canvas.setAttribute("aria-label", mode + " · " + interval + " · " + detail);
    const start = performance.now(),
      prior = previous;
    previous = period;
    const palette = readPalette(host);
    const render = (now: number) => {
      const fraction =
        reduced.matches || prior === period
          ? 1
          : Math.min(1, (now - start) / 650);
      paint(
        canvas,
        palette,
        mode,
        origin,
        destination,
        links,
        period,
        prior,
        fraction * fraction * (3 - 2 * fraction),
        now,
      );
      if (fraction < 1 || (!reduced.matches && mode === "Rivers of light"))
        frame = requestAnimationFrame(render);
    };
    render(start);
  }
  function stop() {
    clearInterval(timer);
    timer = 0;
    play.textContent = "Play";
  }
  play.onclick = () => {
    if (timer) {
      stop();
      return;
    }
    play.textContent = "Pause";
    if (+slider.value === 7) {
      slider.value = "0";
      refresh();
    }
    timer = window.setInterval(() => {
      slider.stepUp();
      refresh();
      if (+slider.value === 7) stop();
    }, 2000);
  };
  slider.oninput = () => {
    stop();
    refresh();
  };
  from.onchange = () => {
    destinations(from, to);
    refresh();
  };
  to.onchange = refresh;
  destinations(from, to);
  const observer = new ResizeObserver(refresh);
  observer.observe(canvas);
  const theme = new MutationObserver(refresh);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-analytics-ui"],
  });
  reduced.addEventListener("change", refresh);
  refresh();
  return () => {
    stop();
    cancelAnimationFrame(frame);
    theme.disconnect();
    observer.disconnect();
    reduced.removeEventListener("change", refresh);
    host.replaceChildren();
  };
}
