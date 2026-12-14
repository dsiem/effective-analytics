import { Effect } from "effect";
import { HttpClient } from "effect/http";
import {
  GenieChat,
  GenieAgent,
  GenieDownload,
  GenieResponseError,
} from "./index.js";
import {
  mapWorkspacePermission,
  ServiceUnavailable,
  unavailable,
} from "@effective-analytics/workbench-core/errors";
import { Workspace } from "@effective-analytics/databricks-workspace";

const permissionCopy = {
  submit: "Even Genie needs permission to send this question.",
  message:
    "This conversation is under lock. You need permission to read Genie’s answer.",
  "query-result":
    "This Genie result is under lock. You need permission to read it.",
  cancel: "You need permission to stop this Genie response.",
};

export const genie = (
  spaceId: string,
  options: { readonly allowDatabricksStorageProxy?: boolean } = {},
) =>
  Effect.map(Workspace, (workspace) => {
    const client = GenieChat.make({
      spaceId,
      request: ({ kind, path, method, body }) =>
        workspace
          .request(path, method, body)
          .pipe(Effect.mapError(mapWorkspacePermission(permissionCopy[kind]))),
    });

    const downloads = GenieDownload.make({
      spaceId,
      allowDatabricksStorageProxy: options.allowDatabricksStorageProxy ?? false,
      request: ({ path, method }) =>
        workspace.request(path, method).pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.mapError((error) =>
            error instanceof ServiceUnavailable
              ? unavailable(error.service, error.message)
              : mapWorkspacePermission(permissionCopy["query-result"])(error),
          ),
        ),
    });
    const agent = GenieAgent.make({
      agentId: spaceId,
      requestJson: ({ kind, path, method }) =>
        workspace
          .request(path, method)
          .pipe(
            Effect.mapError(
              mapWorkspacePermission(
                kind === "agent-cancel"
                  ? permissionCopy.cancel
                  : permissionCopy.message,
              ),
            ),
          ),
      requestEvents: ({ path, body }, read) =>
        workspace
          .requestEvents(path, body, read)
          .pipe(
            Effect.mapError((error) =>
              error instanceof GenieResponseError
                ? error
                : mapWorkspacePermission(permissionCopy.submit)(error),
            ),
          ),
    });

    return { chat: client, agent, downloads };
  });
