import type { Point, Zone } from "./data";

const depth = ([x, y]: Point) => (x * 0.408 + y * 0.913) * 0.63;

export function tideBounds(zones: readonly Zone[]) {
  return zones.map((zone) => {
    let top = depth(zone.c);
    let bottom = top;
    for (const polygon of zone.p)
      for (const ring of polygon)
        for (const point of ring) {
          const y = depth(point);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
    return { top, bottom, peak: Math.max(...zone.d.map(Math.abs)) };
  });
}

export function tideProjection(
  width: number,
  height: number,
  wide: boolean,
  bounds: ReturnType<typeof tideBounds>,
) {
  const scale = wide
    ? Math.min(width / 56000, height / 34500)
    : Math.min(width / 13500, height / 8500);
  let verticalScale = scale;
  let heightPerTrip = height / 1650;
  let offset = height * (wide ? 0.4 : 0.58);
  if (wide) {
    // Fit the whole-city camera once for the largest roof in every period.
    const top = Math.min(
      ...bounds.map((zone) => zone.top * scale - zone.peak * heightPerTrip),
    );
    const bottom = Math.max(...bounds.map((zone) => zone.bottom * scale));
    const inset = Math.min(20, height / 10);
    const fit = Math.min(1, (height - inset * 2) / Math.max(1, bottom - top));
    offset = Math.max(
      inset - top * fit,
      Math.min(height - inset - bottom * fit, offset),
    );
    verticalScale *= fit;
    heightPerTrip *= fit;
  }
  return {
    project: (point: Point): Point => [
      width * (wide ? 0.59 : 0.48) +
        (point[0] * 0.913 - point[1] * 0.408) * scale,
      offset + depth(point) * verticalScale,
    ],
    heightPerTrip,
  };
}
