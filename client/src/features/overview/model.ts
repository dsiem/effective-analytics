import { Schema } from "effect";

export const Series = Schema.Literals(["trips", "revenue"]);
export const Model = Schema.Struct({ series: Series });
export type Model = typeof Model.Type;
export const init = (): Model => ({ series: "trips" });
