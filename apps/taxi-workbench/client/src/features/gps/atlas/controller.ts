import { byId, modes, origins, routes, time, type Mode } from "./data";
import { paint } from "./paint";
import "./style.css";

export function mountAtlas(host: HTMLElement) {
  host.innerHTML = `<div class="atlas-tools"><div role="group" aria-label="Perspective"></div>
 <label>From <select></select></label><label>To <select></select></label></div>
 <canvas role="img"></canvas>
 <div class="atlas-time"><button type="button">Play</button><label>Pickup time <span></span><input aria-label="Time of day" type="range" min="0" max="7" value="5"></label></div>
 <p></p><output></output>`;
  const group = host.querySelector("[role=group]")!;
  const [from, to] = host.querySelectorAll("select");
  if (!from || !to) throw new Error("Missing atlas controls");
  const canvas = host.querySelector("canvas")!;
  const slider = host.querySelector("input")!;
  const play = host.querySelector("button")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let mode: Mode = "Taxi tides",
    timer = 0,
    frame = 0;
  const buttons = modes.map((name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.onclick = () => {
      mode = name;
      refresh();
    };
    group.append(button);
    return button;
  });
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
    buttons.forEach((b) =>
      b.setAttribute("aria-pressed", String(b.textContent === mode)),
    );
    to!.parentElement!.hidden = tides;
    const interval = time(period) + "–" + time(period + 1);
    host.querySelector("span")!.textContent = interval;
    slider.setAttribute("aria-valuetext", interval);
    slider.parentElement!.firstChild!.textContent = tides
      ? "Local time "
      : "Pickup time ";
    const description = tides
      ? "Blue means more drop-offs, amber means more pickups. Height shows the average hourly difference across all trips."
      : mode === "Elastic city"
        ? "Distance from the center shows median ride time. Dots keep their compass direction. Zone outlines are approximate."
        : "Arcs link taxi zones. Brighter blue streams carry more trips. Amber marks your selection.";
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
    const render = (now: number) => {
      const fraction =
        reduced.matches || prior === period
          ? 1
          : Math.min(1, (now - start) / 650);
      paint(
        canvas,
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
  reduced.addEventListener("change", refresh);
  refresh();
  return () => {
    stop();
    cancelAnimationFrame(frame);
    observer.disconnect();
    reduced.removeEventListener("change", refresh);
    host.replaceChildren();
  };
}
