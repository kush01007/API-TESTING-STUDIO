/** Purpose: Lists and manages local projects and their workspace navigation summaries. */

import { descriptionOf, idOf, nameOf } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { createProject, deleteProject, listProjects, updateProject } from "@/services/project.service";

export async function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, access) => ({
    projects: await listProjects(tx, access.id),
    ...(request.headers.has("x-studio-account") && { role: access.role }),
  }));
}

export async function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { name, description }) => {
    return createProject(tx, access, nameOf(name), descriptionOf(description));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, name, description }) => {
    return updateProject(tx, access, idOf(projectId), nameOf(name), descriptionOf(description));
  });
}

export async function DELETE(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId }) => {
    return deleteProject(tx, access, idOf(projectId));
  });
}
