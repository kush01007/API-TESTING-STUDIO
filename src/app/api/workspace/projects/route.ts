/** Purpose: Lists and manages local projects and their workspace navigation summaries. */

import { descriptionOf, idOf, nameOf } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { createProject, deleteProject, listProjects, updateProject } from "@/services/project.service";

export async function GET(request: Request) {
  return workspaceResponse(request, async () => ({ projects: await listProjects() }));
}

export async function POST(request: Request) {
  return workspaceResponse(request, async () => {
    const { name, description } = await workspaceInput(request);
    return createProject(nameOf(name), descriptionOf(description));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, name, description } = await workspaceInput(request);
    return updateProject(idOf(projectId), nameOf(name), descriptionOf(description));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId } = await workspaceInput(request);
    return deleteProject(idOf(projectId));
  });
}
