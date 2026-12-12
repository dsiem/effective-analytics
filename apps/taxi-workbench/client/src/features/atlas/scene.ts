import { Schema } from "effect";
import { Mode, selection, type Atlas, type Link, type Zone } from "./data";

export const RenderInput = Schema.Struct({
  mode: Mode,
  originId: Schema.Int,
  destinationId: Schema.NullOr(Schema.Int),
  period: Schema.Natural,
  playing: Schema.Boolean,
});
export type RenderInput = typeof RenderInput.Type;

type Tides = {
  readonly mode: "Taxi tides";
  readonly origin: Zone;
  readonly period: number;
  readonly prior: number;
};
type Routes = {
  readonly mode: "Elastic city" | "Rivers of light";
  readonly origin: Zone;
  readonly destination: Zone | null;
  readonly links: readonly Link[];
  readonly previous: ReadonlyMap<number, Link> | undefined;
};
export type Scene = Tides | Routes;

export function sceneFor(
  atlas: Atlas,
  input: RenderInput,
  prior: number,
): Scene {
  const { mode, period } = input;
  const { origin, destination } = selection(
    atlas,
    input.originId,
    input.destinationId,
  );
  if (mode === "Taxi tides")
    return { mode, origin: origin.zone, period, prior };
  return {
    mode,
    origin: origin.zone,
    destination,
    links: [...(origin.periods.get(period)?.values() ?? [])],
    previous: origin.periods.get(prior),
  };
}
