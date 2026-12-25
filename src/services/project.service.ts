/**
 * Purpose: Handles project-related application logic and persistence operations.
 */

import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import type { CollectionSummary } from "@/features/workspace/workspace-data";

const byName = [{ name: "asc" }, { id: "asc" }] as const;

export function projectScope(workspaceId: string, projectId: string) {
  return { id: projectId, workspaceId };
}

export function listProjects(tx: WorkspaceTransaction, workspaceId: string) {
  return tx.project.findMany({
    where: { workspaceId },
    orderBy: [...byName],
    select: {
      id: true, name: true, description: true,
      requests: { where: { collectionId: null }, orderBy: [...byName], select: { id: true, name: true, method: true } },
      collections: { orderBy: [...byName], select: {
        id: true, name: true, parentCollectionId: true,
        requests: { orderBy: [...byName], select: { id: true, name: true, method: true } },
      } },
    },
  }).then(async (projects) => {
    if (!projects.length) return [];
    // Existing resources retain their alphabetical layout. Import activity
    // supplies an explicit sibling order for the newly imported resources.
    const order = new Map((await tx.workspaceActivity.findMany({
      where: { workspaceId, action: "imported", resourceType: { in: ["collection", "saved request"] } },
      select: { resourceId: true, createdAt: true },
    })).map(({ resourceId, createdAt }) => [resourceId, createdAt.getTime()]));
    return projects.map((project) => {
      const folders: CollectionSummary[] = project.collections.map((folder) => ({
        ...folder, importOrder: order.get(folder.id), children: [],
        requests: folder.requests.map((request) => ({ ...request, importOrder: order.get(request.id), incomplete: request.method === null })),
      }));
      const byId = new Map(folders.map((folder) => [folder.id, folder]));
      const roots = folders.filter((folder) => !folder.parentCollectionId);
      for (const folder of folders) {
        if (folder.parentCollectionId) byId.get(folder.parentCollectionId)?.children.push(folder);
      }
      return { ...project, requests: project.requests.map((request) => ({ ...request, importOrder: order.get(request.id), incomplete: request.method === null })), collections: roots };
    });
  });
}

export async function createProject(tx: WorkspaceTransaction, access: WorkspaceAccess, name: string, description: string) {
  const project = await tx.project.create({ data: { workspaceId: access.id, name, description }, select: { id: true } });
  await recordWorkspaceActivity(tx, access, "created", "project", project.id);
  return project;
}

export async function updateProject(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, name: string, description: string) {
  const project = await tx.project.update({ where: projectScope(access.id, projectId), data: { name, description }, select: { id: true } });
  await recordWorkspaceActivity(tx, access, "updated", "project", project.id);
  return project;
}

export async function deleteProject(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string) {
  const project = await tx.project.delete({ where: projectScope(access.id, projectId), select: { id: true } });
  await recordWorkspaceActivity(tx, access, "deleted", "project", project.id);
  return project;
}
