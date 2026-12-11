import raw from "./atlas.json?raw";
export type Point = [number, number];
export type Zone = {
  i: number;
  n: string;
  c: Point;
  p: Point[][][];
  d: number[];
};
export type Route = [
  origin: number,
  destination: number,
  period: number,
  minutes: number,
  trips: number,
];
export const { zones, routes }: { zones: Zone[]; routes: Route[] } =
  JSON.parse(raw);
export const byId = new Map(zones.map((z) => [z.i, z]));
export const origins = [161, 186, 230, 79, 132, 138];
export const modes = ["Taxi tides", "Elastic city", "Rivers of light"] as const;
export type Mode = (typeof modes)[number];
export const time = (h: number) =>
  String((h * 3) % 24).padStart(2, "0") + ":00";
