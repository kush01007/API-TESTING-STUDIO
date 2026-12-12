/** Purpose: Validates assignable team roles at the HTTP boundary. */

import { WorkspaceInputError } from "./workspace-data";

export function invitedRoleOf(role: unknown) {
  if (role === "EDITOR" || role === "VIEWER") return role;
  throw new WorkspaceInputError("Choose Editor or Viewer.");
}
