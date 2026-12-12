// Canvas needs computed colors, including light-dark() and per-app overrides.
export function readPalette(host: HTMLElement) {
  const probe = document.createElement("span");
  probe.hidden = true;
  host.append(probe);
  const color = (value: string) => {
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  try {
    return {
      font: getComputedStyle(host).fontFamily,
      surface: color("var(--wb-surface)"),
      text: color("var(--wb-foreground)"),
      muted: color("var(--wb-muted)"),
      border: color("var(--wb-border)"),
      land: color(
        "color-mix(in srgb, var(--wb-chart-color) 12%, var(--wb-surface))",
      ),
      chart: color("var(--wb-chart-color)"),
      dropoff: color("var(--wb-warning)"),
      pickupShadow: color(
        "color-mix(in srgb, var(--wb-chart-color) 68%, var(--wb-foreground))",
      ),
      dropoffShadow: color(
        "color-mix(in srgb, var(--wb-warning) 68%, var(--wb-foreground))",
      ),
      spoke: color(
        "color-mix(in srgb, var(--wb-chart-color) 26%, transparent)",
      ),
    };
  } finally {
    probe.remove();
  }
}
export type Palette = ReturnType<typeof readPalette>;
