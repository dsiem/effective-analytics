import { Effect, Option } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

const Atlas = Mount.make("TaxiAtlas", {}, (host: HTMLElement) =>
  Effect.gen(function* () {
    host.textContent = "Loading taxi atlas…";
    const module = yield* Effect.tryPromise(() => import("./controller")).pipe(
      Effect.option,
    );
    if (Option.isNone(module)) {
      host.textContent = "Unable to load the atlas. Switch maps and try again.";
      return;
    }
    const dispose = module.value.mountAtlas(host);
    yield* Effect.addFinalizer(() => Effect.sync(dispose));
    yield* Effect.never;
  }).pipe(Effect.scoped, Effect.as(Component.noop)),
);

export const atlasPage = <Message>(h: Html.H<Message>) =>
  h.div.key("atlas").class("wb-card taxi-atlas").onMount(Atlas());
