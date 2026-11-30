import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Effect, Redacted } from "effect";
import type { GenieAgent } from "@dsiem/genie-client";
import type {
  GenieInput,
  GenieOperation,
  GenieQueryPath,
} from "@dsiem/taxi-contracts/genie";
import {
  type PermissionDenied,
  type ServiceUnavailable,
  permissionDenied,
  unavailable,
} from "../errors.js";
import { Settings } from "../settings.js";
import type { GenieOperations } from "./service.js";

type Conversation = Pick<GenieOperation, "conversationId" | "mode">;

type GenieViewerAccess = {
  readonly grantFor: (conversationId: string) => string | undefined;
  readonly requireGrant: (
    conversationId: string,
    grant: string | undefined,
  ) => Effect.Effect<void, PermissionDenied>;
};

const localAccess: GenieViewerAccess = {
  grantFor: () => undefined,
  requireGrant: () => Effect.void,
};

const makeConversationAccess = Effect.gen(function* () {
  const settings = yield* Settings;
  const app = settings.appName.trim();
  const secret = app ? Redacted.value(settings.clientSecret) : randomBytes(32);
  return (
    viewerId: string | undefined,
    mode: Conversation["mode"],
  ): Effect.Effect<
    GenieViewerAccess,
    PermissionDenied | ServiceUnavailable<"genie">
  > => {
    const delegated =
      (mode === "agent"
        ? settings.auth.genieAgent
        : settings.auth.genieChat) === "user";
    const delegatedDownload =
      mode !== "agent" && settings.auth.genieDownload === "user";
    if (!app && !delegated && !delegatedDownload)
      return Effect.succeed(localAccess);
    const viewer = viewerId?.trim();
    if (!viewer)
      return Effect.fail(permissionDenied("Sign in to use Genie in this app."));
    if (!secret)
      return Effect.fail(
        unavailable(
          "genie",
          "Genie viewer access is unavailable. Try again later.",
        ),
      );

    const grantFor = (conversationId: string) =>
      createHmac("sha256", secret)
        .update(
          JSON.stringify([
            "genie-conversation/v1",
            settings.host,
            app,
            settings.genieSpaceId.trim(),
            viewer,
            mode ?? "chat",
            conversationId,
            ...(delegated ? ["user"] : []),
            ...(delegatedDownload ? ["user-download"] : []),
          ]),
        )
        .digest("base64url");

    return Effect.succeed({
      grantFor,
      requireGrant: (conversationId, grant) =>
        grant &&
        /^[A-Za-z0-9_-]{43}$/.test(grant) &&
        timingSafeEqual(
          Buffer.from(grantFor(conversationId)),
          Buffer.from(grant),
        )
          ? Effect.void
          : Effect.fail(
              permissionDenied(
                "This Genie conversation is unavailable to you. Start a new conversation.",
              ),
            ),
    });
  };
});

export const withGenieAccess = ({
  submit,
  poll,
  cancel,
  result,
  downloadCsv,
}: GenieOperations) =>
  Effect.gen(function* () {
    const accessFor = yield* makeConversationAccess;
    const withGrant = <A extends Conversation>(
      access: GenieViewerAccess,
      value: A,
    ) => {
      const grant = access.grantFor(value.conversationId);
      return grant === undefined ? value : { ...value, grant };
    };

    const forViewer = (viewerId: string | undefined) => {
      const authorized = <A, E, R>(
        conversation: Conversation,
        grant: string | undefined,
        run: (access: GenieViewerAccess) => Effect.Effect<A, E, R>,
      ) =>
        Effect.gen(function* () {
          const access = yield* accessFor(viewerId, conversation.mode);
          yield* access.requireGrant(conversation.conversationId, grant);
          return yield* run(access);
        });

      return Effect.succeed({
        submit: (input: typeof GenieInput.Type, grant?: string) =>
          Effect.gen(function* () {
            const access = yield* accessFor(viewerId, input.mode);
            if (input.conversationId !== undefined)
              yield* access.requireGrant(input.conversationId, grant);
            return withGrant<GenieOperation>(access, yield* submit(input));
          }),
        poll: (operation: GenieOperation, grant?: string) =>
          authorized(operation, grant, () => poll(operation)),
        cancel: (operation: GenieAgent.Operation, grant?: string) =>
          authorized(
            { conversationId: operation.conversationId, mode: "agent" },
            grant,
            () => cancel(operation),
          ),
        result: (operation: GenieOperation, grant?: string) =>
          authorized(operation, grant, (access) =>
            Effect.map(result(operation), (reply) => withGrant(access, reply)),
          ),
        downloadCsv: (reference: GenieQueryPath, grant?: string) =>
          authorized(reference, grant, () => downloadCsv(reference)),
      });
    };
    return { forViewer };
  });
