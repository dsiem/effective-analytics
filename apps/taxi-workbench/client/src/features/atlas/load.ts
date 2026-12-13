import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { Snapshot } from "./data";

const decode = Schema.decodeSync(Schema.fromJsonString(Snapshot));
export const atlasLoadError = "Unable to load the atlas.";

export class AtlasSnapshot extends Query.Service<AtlasSnapshot>()(
  "AtlasSnapshot",
  {
    success: Snapshot,
    error: Schema.String,
    staleTime: "Infinity",
    server: false,
  },
) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: async () => {
        const { default: raw } = await import("./atlas.json?raw");
        return decode(raw);
      },
      catch: () => atlasLoadError,
    }),
  );
}
