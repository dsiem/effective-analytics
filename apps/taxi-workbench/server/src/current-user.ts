import type { UserIdentity } from "@effective-analytics/workbench-core/contracts";
import { Context, Effect, Exit, Layer, Schema } from "effect";
import { Settings } from "./settings.js";
import { Workspace } from "./workspace.js";

const WorkspaceUser = Schema.Struct({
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
      name: user.displayName?.trim() || user.userName,
      email: user.userName,
    })),
    Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? "5 minutes" : 0)),
  );

  type Headers = Readonly<Record<string, string | undefined>>;
  const local =
    settings.clientId || settings.appName || !settings.host
      ? Effect.succeed(null)
      : localUser.pipe(Effect.orElseSucceed(() => null));

  return {
    profile: (headers: Headers): Effect.Effect<UserIdentity | null> => {
      const email = headers["x-forwarded-email"]?.trim() || null;
      const name = headers["x-forwarded-preferred-username"]?.trim() || email;
      if (name) return Effect.succeed({ name, email });
      return headers["x-forwarded-user"]?.trim() ? Effect.succeed(null) : local;
    },
  };
});

export class CurrentViewer extends Context.Service<
  CurrentViewer,
  Effect.Success<typeof makeCurrentUser>
>()("app/CurrentViewer") {
  static readonly layer = Layer.effect(this, makeCurrentUser);
}
