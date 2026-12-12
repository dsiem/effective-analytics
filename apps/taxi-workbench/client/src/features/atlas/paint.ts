import type { Point, Zone } from "./data";
import type { Palette } from "./palette";
import { tideProjection, type tideBounds } from "./projection";
import type { Scene } from "./scene";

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
  zones: readonly Zone[],
  bounds: ReturnType<typeof tideBounds>,
  { origin, period, prior }: Extract<Scene, { mode: "Taxi tides" }>,
  fraction: number,
) {
  const { project, heightPerTrip } = tideProjection(
    w,
    h,
    origin.i === 132 || origin.i === 138,
    bounds,
  );
  const areas = zones
    .map((z) => ({ z, pos: project(z.c) }))
    .sort((a, b) => a.pos[1] - b.pos[1]);
  let selected: Point = project(origin.c);
  for (const { z, pos } of areas) {
    const v = mix(z.d[prior]!, z.d[period]!, fraction);
    const height = Math.abs(v) * heightPerTrip;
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
  zones: readonly Zone[],
  {
    origin,
    destination,
    links,
    previous,
  }: Exclude<Scene, { mode: "Taxi tides" }>,
  fraction: number,
) {
  const unit = Math.min(w - 36, h - 40) / 150;
  const controls = links.map(({ zone, minutes }) => {
    const x = zone.c[0] - origin.c[0];
    const y = zone.c[1] - origin.c[1];
    const k =
      (mix(previous?.get(zone.i)?.minutes ?? minutes, minutes, fraction) *
        unit) /
      (Math.hypot(x, y) || 1);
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
  background(c, palette, warp, zones);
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
  if (end && destination)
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
  zones: readonly Zone[],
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
  zones: readonly Zone[],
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
    const context = layer.getContext("2d");
    if (!context) {
      background(c, palette, project, zones);
      return;
    }
    context.setTransform(c.getTransform());
    background(context, palette, project, zones);
    backdrops.set(palette, layer);
  }
  c.drawImage(layer, 0, 0, canvas.clientWidth, canvas.clientHeight);
}

function rivers(
  c: CanvasRenderingContext2D,
  palette: Palette,
  w: number,
  h: number,
  zones: readonly Zone[],
  { origin, destination, links }: Exclude<Scene, { mode: "Taxi tides" }>,
  elapsed: number,
) {
  const scale = Math.min(w / 48000, h / 39000);
  const project: Project = ([x, y]) => [
    w * 0.48 + x * scale,
    h * 0.43 + y * scale * 0.72,
  ];
  riverMap(c, palette, project, zones);
  const [x, y] = project(origin.c);
  const max = Math.max(1, ...links.map((link) => link.trips));
  for (const { zone, trips } of links) {
    const [a, b] = project(zone.c);
    const peak = Math.max(8, Math.min(y, b) - Math.hypot(x - a, y - b) * 0.47);
    const strength = Math.sqrt(trips / max);
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo((x + a) / 2, peak, a, b);
    c.strokeStyle = zone === destination ? palette.text : palette.chart;
    c.globalAlpha = zone === destination ? 1 : 0.17 + 0.65 * strength;
    c.lineWidth = zone === destination ? 2 : 1;
    c.stroke();
    c.fillStyle = c.strokeStyle;
    c.globalAlpha = 0.95;
    const particles = Math.ceil(7 * strength);
    for (let i = 0; i < particles; i++) {
      const t = (elapsed / 4200 + zone.i * 0.371 + i / particles) % 1;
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
  if (destination && links.some((link) => link.zone === destination))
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
  c: CanvasRenderingContext2D,
  palette: Palette,
  zones: readonly Zone[],
  bounds: ReturnType<typeof tideBounds>,
  scene: Scene,
  fraction: number,
  elapsed: number,
) {
  const { canvas } = c;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const ratio = Math.min(2, window.devicePixelRatio);
  if (!w || !h) return;
  if (
    canvas.width !== Math.round(w * ratio) ||
    canvas.height !== Math.round(h * ratio)
  ) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, w, h);
  c.globalAlpha = 1;
  switch (scene.mode) {
    case "Taxi tides":
      return tides(c, palette, w, h, zones, bounds, scene, fraction);
    case "Elastic city":
      return elastic(c, palette, w, h, zones, scene, fraction);
    case "Rivers of light":
      return rivers(c, palette, w, h, zones, scene, elapsed);
  }
}
