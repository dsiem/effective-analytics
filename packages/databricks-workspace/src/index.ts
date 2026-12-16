export {
  Workspace,
  workspace,
  workspaceOrigin,
  forwardedUserId,
  viewerRequest,
  type Principal,
  type ProxyHeaders,
} from "./workspace.js";
export type {
  AccessToken,
  AccessTokenError,
  AppCredentials,
} from "./credentials.js";
export {
  InvalidRequest,
  PermissionDenied,
  ServiceUnavailable,
  permissionDenied,
  unavailable,
  OperationTimeout,
  UpstreamError,
  isWorkspacePermissionDenied,
  mapWorkspacePermission,
  type WorkspaceRequestError,
} from "./errors.js";
export { makeAdmission } from "./admission.js";
