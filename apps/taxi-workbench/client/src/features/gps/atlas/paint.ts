import {
  byId,
  zones,
  routes,
  type Route,
  type Point,
  type Zone,
  type Mode,
} from "./data";

import type { Palette } from "./palette";
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
type Project = (p: Point) => Point;

function outline(zone: Zone, project: Project) {
  const shape = new Path2D();
  for (const polygon of zone.p)
    for (const ring of polygon) {
      ring.forEach((point, index) => {
        const [x, y] = project(point);
        if (index === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      });
      shape.closePath();
    }
  return shape;
}

function marker(
  c: CanvasRenderingContext2D,
  palette: Palette,
  [x, y]: Point,
  text: string,
  color: string,
  below = false,
) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, 5, 0, Math.PI * 2);
  c.fill();
  c.font = "600 13px " + palette.font;
  c.textAlign = "center";
  const half = c.measureText(text).width / 2 + 6;
  const width = c.canvas.clientWidth;
  const left = Math.max(half, Math.min(width - half, x));
  const top = y < 35 || below ? y + 24 : y - 13;
  c.lineWidth = 4;
  c.strokeStyle = palette.surface;
  c.strokeText(text, left, top);
  c.fillText(text, left, top);
}

function tides(
  c: CanvasRenderingContext2D,
  palette: Palette,
  w: number,
  h: number,
  origin: Zone,
  period: number,
  prior: number,
  f: number,
) {
  const wide = origin.i === 132 || origin.i === 138;
  const scale = wide
    ? Math.min(w / 56000, h / 34500)
    : Math.min(w / 13500, h / 8500);
  const project: Project = ([x, y]) => [
    w * (wide ? 0.59 : 0.48) + (x * 0.913 - y * 0.408) * scale,
    h * (wide ? 0.4 : 0.58) + (x * 0.408 + y * 0.913) * scale * 0.63,
  ];
  const areas = zones
    .map((z) => ({ z, pos: project(z.c) }))
    .sort((a, b) => a.pos[1] - b.pos[1]);
  let selected: Point = project(origin.c);
  for (const { z, pos } of areas) {
    const v = mix(z.d[prior]!, z.d[period]!, f);
    const height = (Math.abs(v) * h) / 1650;
    const shape = outline(z, project);
    c.save();
    const wall = c.createLinearGradient(0, pos[1] - height, 0, pos[1] + 15);
    wall.addColorStop(0, v > 0 ? palette.chart : palette.dropoff);
    wall.addColorStop(1, v > 0 ? palette.pickupShadow : palette.dropoffShadow);
    c.fillStyle = wall;
    for (let i = 0; i < height; i += 2) {
      c.save();
      c.translate(0, -i);
      c.fill(shape, "evenodd");
      c.restore();
    }
    c.translate(0, -height);
    c.fillStyle = palette.land;
    c.fill(shape, "evenodd");
    c.fillStyle = v > 0 ? palette.chart : palette.dropoff;
    c.globalAlpha = Math.min(1, Math.sqrt(Math.abs(v) / 160));
    c.fill(shape, "evenodd");
    c.globalAlpha = 1;
    c.strokeStyle = z === origin ? palette.text : palette.surface;
    c.lineWidth = z === origin ? 2 : 0.65;
    c.stroke(shape);
    c.restore();
    if (z === origin) selected = [pos[0], pos[1] - height];
  }
  marker(c, palette, selected, origin.n, palette.text);
}

function elastic(
  c: CanvasRenderingContext2D,
  palette: Palette,
  w: number,
  h: number,
  origin: Zone,
  destination: Zone,
  links: Route[],
  prior: number,
  f: number,
) {
  const unit = Math.min(w - 36, h - 40) / 150;
  const old = new Map(
    routes
      .filter((r) => r[0] === origin.i && r[2] === prior)
      .map((r) => [r[1], r[3]]),
  );
  const controls = links.map(([, id, , minutes]) => {
    const zone = byId.get(id)!;
    const x = zone.c[0] - origin.c[0],
      y = zone.c[1] - origin.c[1];
    const k =
      (mix(old.get(id) ?? minutes, minutes, f) * unit) / Math.hypot(x, y);
    return { zone, x, y, u: x * k, v: y * k };
  });
  // Interpolate displacement on a coarse grid so adjacent zones share edges.
  const grid = new Map<number, Point>();
  function node(i: number, j: number): Point {
    const key = i * 1000 + j;
    const cached = grid.get(key);
    if (cached) return cached;
    let dx = 0,
      dy = 0;
    const x = i * 800,
      y = j * 800;
    let weight = 1 / (x * x + y * y + 40000) ** 2;
    for (const p of controls) {
      const a = 1 / ((p.x - x) ** 2 + (p.y - y) ** 2 + 40000) ** 2;
      dx += (p.u - (p.x * unit) / 450) * a;
      dy += (p.v - (p.y * unit) / 450) * a;
      weight += a;
    }
    const result: Point = [dx / weight, dy / weight];
    grid.set(key, result);
    return result;
  }
  const warp: Project = ([lon, lat]) => {
    const x = lon - origin.c[0],
      y = lat - origin.c[1];
    const i = Math.floor(x / 800),
      j = Math.floor(y / 800),
      s = x / 800 - i,
      t = y / 800 - j;
    const interpolate = (axis: 0 | 1) =>
      mix(
        mix(node(i, j)[axis], node(i + 1, j)[axis], s),
        mix(node(i, j + 1)[axis], node(i + 1, j + 1)[axis], s),
        t,
      );
    return [
      w / 2 + (x * unit) / 450 + interpolate(0),
      h / 2 + (y * unit) / 450 + interpolate(1),
    ];
  };
  background(c, palette, warp);
  c.font = "12px " + palette.font;
  c.textAlign = "right";
  for (const n of [15, 30, 45, 60]) {
    c.beginPath();
    c.arc(w / 2, h / 2, n * unit, 0, Math.PI * 2);
    c.strokeStyle = palette.border;
    c.stroke();
    c.fillStyle = palette.muted;
    c.fillText(
      n + " min",
      w / 2 - n * unit * 0.8 - 3,
      h / 2 - n * unit * 0.6 - 3,
    );
  }
  for (const p of controls) {
    const x = w / 2 + p.u,
      y = h / 2 + p.v;
    c.beginPath();
    c.moveTo(w / 2, h / 2);
    c.lineTo(x, y);
    c.strokeStyle = p.zone === destination ? palette.text : palette.spoke;
    c.lineWidth = p.zone === destination ? 2 : 1;
    c.stroke();
    c.beginPath();
    c.arc(x, y, 3, 0, Math.PI * 2);
    c.fillStyle = palette.chart;
    c.fill();
  }
  marker(c, palette, [w / 2, h / 2], origin.n, palette.text);
  const end = controls.find((p) => p.zone === destination);
  if (end)
    marker(
      c,
      palette,
      [w / 2 + end.u, h / 2 + end.v],
      destination.n,
      palette.text,
      true,
    );
}

function background(
  c: CanvasRenderingContext2D,
  palette: Palette,
  project: Project,
) {
  c.fillStyle = palette.land;
  c.strokeStyle = palette.surface;
  c.lineWidth = 0.8;
  for (const zone of zones) {
    const path = outline(zone, project);
    c.fill(path, "evenodd");
    c.stroke(path);
  }
}

// Only the particles move between frames. Reuse the projected basemap.
const backdrops = new WeakMap<Palette, HTMLCanvasElement>();
function riverMap(
  c: CanvasRenderingContext2D,
  palette: Palette,
  project: Project,
) {
  const { canvas } = c;
  let layer = backdrops.get(palette);
  if (
    !layer ||
    layer.width !== canvas.width ||
    layer.height !== canvas.height
  ) {
    layer = document.createElement("canvas");
    layer.width = canvas.width;
    layer.height = canvas.height;
    const context = layer.getContext("2d")!;
    context.setTransform(c.getTransform());
    background(context, palette, project);
    backdrops.set(palette, layer);
  }
  c.drawImage(layer, 0, 0, canvas.clientWidth, canvas.clientHeight);
}

function rivers(
  c: CanvasRenderingContext2D,
  palette: Palette,
  w: number,
  h: number,
  origin: Zone,
  destination: Zone,
  links: Route[],
  now: number,
) {
  const scale = Math.min(w / 48000, h / 39000);
  const project: Project = ([x, y]) => [
    w * 0.48 + x * scale,
    h * 0.43 + y * scale * 0.72,
  ];
  riverMap(c, palette, project);
  const [x, y] = project(origin.c);
  const max = Math.max(1, ...links.map((r) => r[4]));
  for (const [, id, , , count] of links) {
    const [a, b] = project(byId.get(id)!.c);
    const peak = Math.max(8, Math.min(y, b) - Math.hypot(x - a, y - b) * 0.47);
    const strength = Math.sqrt(count / max);
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo((x + a) / 2, peak, a, b);
    c.strokeStyle = id === destination.i ? palette.text : palette.chart;
    c.globalAlpha = id === destination.i ? 1 : 0.17 + 0.65 * strength;
    c.lineWidth = id === destination.i ? 2 : 1;
    c.stroke();
    c.fillStyle = c.strokeStyle;
    c.globalAlpha = 0.95;
    const particles = Math.ceil(7 * strength);
    for (let i = 0; i < particles; i++) {
      const t = (now / 4200 + id * 0.371 + i / particles) % 1;
      c.beginPath();
      c.arc(
        mix(x, a, t),
        mix(mix(y, peak, t), mix(peak, b, t), t),
        1.6,
        0,
        Math.PI * 2,
      );
      c.fill();
    }
  }
  marker(c, palette, [x, y], origin.n, palette.text);
  if (links.some((r) => r[1] === destination.i))
    marker(
      c,
      palette,
      project(destination.c),
      destination.n,
      palette.text,
      true,
    );
}

export function paint(
  canvas: HTMLCanvasElement,
  palette: Palette,
  mode: Mode,
  origin: Zone,
  destination: Zone,
  links: Route[],
  period: number,
  prior: number,
  f: number,
  now: number,
) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    ratio = Math.min(2, window.devicePixelRatio);
  if (!w || !h) return;
  if (
    canvas.width !== Math.round(w * ratio) ||
    canvas.height !== Math.round(h * ratio)
  ) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const c = canvas.getContext("2d")!;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, w, h);
  c.globalAlpha = 1;
  if (mode === "Taxi tides") tides(c, palette, w, h, origin, period, prior, f);
  else if (mode === "Elastic city")
    elastic(c, palette, w, h, origin, destination, links, prior, f);
  else rivers(c, palette, w, h, origin, destination, links, now);
}
