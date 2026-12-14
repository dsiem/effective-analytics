import { Context, Effect, Exit, Layer, Schema } from "effect";
import type { SavedFilterViewer } from "@effective-analytics/workbench-core/saved-filters";
import { Settings } from "./settings.js";
import { Workspace } from "./workspace.js";

const WorkspaceUser = Schema.Struct({
  id: Schema.optionalKey(Schema.NonEmptyString),
  displayName: Schema.optionalKey(Schema.String),
  userName: Schema.NonEmptyString,
});

const makeCurrentUser = Effect.gen(function* () {
  const settings = yield* Settings;
  const workspace = yield* Workspace;
  const localUser = yield* Effect.suspend(() =>
    workspace.request("/api/2.0/preview/scim/v2/Me"),
  ).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(WorkspaceUser)),
    Effect.map((user) => ({
      id: user.id ? "local:" + user.id : null,
      author: {
        name: user.displayName?.trim() || user.userName,
        email: user.userName,
      },
    })),
    Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "5 minutes" : 0)),
  );

  type Headers = Readonly<Record<string, string | undefined>>;
  const resolve = (headers: Headers) => {
    const email = headers["x-forwarded-email"]?.trim() || null;
    const name = headers["x-forwarded-preferred-username"]?.trim() || email;
    const id = headers["x-forwarded-user"]?.trim();
    if (id || name)
      return Effect.succeed({
        id: id ? "proxy:" + id : null,
        author: name ? { name, email } : null,
      });

    // Only a local developer can use /Me. In an app it identifies the service principal.
    if (settings.clientId || settings.appName || !settings.host)
      return Effect.succeed(null);
    return localUser.pipe(Effect.orElseSucceed(() => null));
  };

  return {
    profile: (headers: Headers) =>
      Effect.map(resolve(headers), (viewer) => viewer?.author ?? null),
    savedFilterViewer: (
      headers: Headers,
    ): Effect.Effect<SavedFilterViewer | null> =>
      Effect.map(resolve(headers), (viewer) =>
        viewer?.id ? { id: viewer.id, author: viewer.author } : null,
      ),
  };
});

export class CurrentViewer extends Context.Service<
  CurrentViewer,
  Effect.Success<typeof makeCurrentUser>
>()("app/CurrentViewer") {
  static readonly layer = Layer.effect(this, makeCurrentUser);
}
