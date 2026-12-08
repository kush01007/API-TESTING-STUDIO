/**
 * Purpose: Handles project-related application logic and persistence operations.
 */

import { workspaceDb } from "@/lib/db";

const localProject = { ownerId: null } as const;
const byName = [{ name: "asc" }, { id: "asc" }] as const;

export function projectScope(projectId: string) {
  return { id: projectId, ...localProject };
}

export function listProjects() {
  return workspaceDb().project.findMany({
    where: localProject,
    orderBy: [...byName],
    select: {
      id: true, name: true, description: true,
      collections: {
        orderBy: [...byName],
        select: {
          id: true, name: true,
          requests: { orderBy: [...byName], select: { id: true, name: true, method: true } },
        },
      },
    },
  });
}

export function createProject(name: string, description: string) {
  return workspaceDb().project.create({ data: { ...localProject, name, description }, select: { id: true } });
}

export function updateProject(projectId: string, name: string, description: string) {
  return workspaceDb().project.update({ where: projectScope(projectId), data: { name, description }, select: { id: true } });
}

export function deleteProject(projectId: string) {
  return workspaceDb().project.delete({ where: projectScope(projectId), select: { id: true } });
}
