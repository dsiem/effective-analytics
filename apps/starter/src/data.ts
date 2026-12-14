import type { SourceRow } from "./report.js";

export const table: readonly [string, string, string] | null = null;

const collections = ["Dune", "Cove", "Cove", "Grove", "Dune", "Cove", "Reef"];
export const sample = Array.from({ length: 84 }, (_, i) => ({
  Dispatch_ID: "D-" + (1001 + i),
  Date: `2026-06-${String(28 - Math.floor(i / 3)).padStart(2, "0")}`,
  Collection: collections[i % collections.length]!,
  Finish: ["Celadon", "Salt", "Clay", "Ink", "Ochre"][i % 5]!,
  Pieces: 2 + ((17 * i) % 46),
  Studio: ["Kyoto", "Lisbon", "Portland", "Copenhagen"][i % 4]!,
})) satisfies SourceRow[];
