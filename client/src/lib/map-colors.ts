const lowActivity =
  "color-mix(in oklab, var(--chart-color) 20%, var(--surface))";
const highActivity = "var(--chart-color)";

export const activityGradient = `linear-gradient(to right in srgb, ${lowActivity}, ${highActivity})`;

// Resolve the legend's CSS colors, including color-mix and theme tokens, to
// the numeric RGBA values that WebGL accepts.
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
    const low = resolve(lowActivity);
    const high = resolve(highActivity);
    return {
      surface: resolve("var(--surface)"),
      highActivity: high,
      activity(level: number): ReturnType<typeof resolve> {
        const mix = (start: number, end: number) =>
          Math.round(start + (end - start) * level);
        return [
          mix(low[0], high[0]),
          mix(low[1], high[1]),
          mix(low[2], high[2]),
          mix(low[3], high[3]),
        ];
      },
    };
  } finally {
    probe.remove();
  }
}
