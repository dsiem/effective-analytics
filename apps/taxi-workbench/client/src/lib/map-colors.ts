const activityStops = [
  "light-dark(#c8e7f8, #29417b)",
  "light-dark(#438fa8, #429cae)",
  "light-dark(#bb581c, #f4a345)",
];
const highActivity = "light-dark(#741630, #fff1a8)";

export const activityGradient = `linear-gradient(to right in srgb, ${[...activityStops, highActivity].join(", ")})`;

// Resolve the legend's theme colors to the numeric RGBA values WebGL accepts.
export function mapColors(element: HTMLElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Unable to resolve map colors");
  const probe = document.createElement("span");
  probe.hidden = true;
  element.append(probe);
  const resolve = (color: string): [number, number, number, number] => {
    probe.style.color = color;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(
      0,
      0,
      1,
      1,
    ).data;
    return [r, g, b, a];
  };
  try {
    const stops = activityStops.map(resolve);
    const high = resolve(highActivity);
    return {
      surface: resolve("var(--wb-surface)"),
      outline: resolve("color-mix(in srgb, var(--wb-muted) 55%, transparent)"),
      highActivity: high,
      activity(level: number): ReturnType<typeof resolve> {
        const position = level * stops.length;
        const index = Math.floor(position);
        const weight = position - index;
        const from = stops[index] ?? high;
        const to = stops[index + 1] ?? high;
        const mix = (start: number, end: number) =>
          Math.round(start + (end - start) * weight);
        return [
          mix(from[0], to[0]),
          mix(from[1], to[1]),
          mix(from[2], to[2]),
          mix(from[3], to[3]),
        ];
      },
    };
  } finally {
    probe.remove();
  }
}
