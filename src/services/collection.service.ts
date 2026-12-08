/**
 * Purpose: Handles collection management logic and database operations within projects.
 */

import { workspaceDb } from "@/lib/db";
import { projectScope } from "./project.service";

export function collectionScope(projectId: string, collectionId: string) {
  return { id: collectionId, projectId, project: projectScope(projectId) };
}

export function createCollection(projectId: string, name: string) {
  return workspaceDb().collection.create({
    data: { name, project: { connect: projectScope(projectId) } }, select: { id: true },
  });
}

export function updateCollection(projectId: string, collectionId: string, name: string) {
  return workspaceDb().collection.update({
    where: collectionScope(projectId, collectionId), data: { name }, select: { id: true },
  });
}

export function deleteCollection(projectId: string, collectionId: string) {
  return workspaceDb().collection.delete({ where: collectionScope(projectId, collectionId), select: { id: true } });
}
