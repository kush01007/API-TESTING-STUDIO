/**
 * Purpose: Handles project-related application logic and persistence operations.
 */

import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import type { CollectionSummary, RequestSummary } from "@/features/workspace/workspace-data";

const byName = [{ name: "asc" }, { id: "asc" }] as const;

export function projectScope(workspaceId: string, projectId: string) {
  return { id: projectId, workspaceId };
}

export async function listProjects(tx: WorkspaceTransaction, workspaceId: string) {
  const projects = await tx.project.findMany({ where: { workspaceId }, orderBy: [...byName],
    select: { id: true, name: true, description: true } });
  if (!projects.length) return [];
  // A single ordered projection avoids two nested request loads and an additional activity round trip.
  type Resource = { id: string; projectId: string; name: string; parent: string | null; folder: boolean;
    method: RequestSummary["method"]; imported: Date | null };
  const rows = await tx.$queryRaw<Resource[]>`
    WITH resources AS (
      SELECT c.id, c."projectId", c.name, c."parentCollectionId" AS parent, true AS folder, NULL::text AS method
      FROM "Collection" c JOIN "Project" p ON p.id = c."projectId" WHERE p."workspaceId" = ${workspaceId}::uuid
      UNION ALL
      SELECT r.id, r."projectId", r.name, r."collectionId", false, r.method::text
      FROM "SavedRequest" r JOIN "Project" p ON p.id = r."projectId" WHERE p."workspaceId" = ${workspaceId}::uuid
    ), imports AS (
      SELECT "resourceId", max("createdAt") AS imported FROM "WorkspaceActivity"
      WHERE "workspaceId" = ${workspaceId}::uuid AND action = 'imported' AND "resourceType" IN ('collection','saved request')
      GROUP BY "resourceId"
    )
    SELECT resources.*, imports.imported FROM resources LEFT JOIN imports ON imports."resourceId" = resources.id
    ORDER BY folder DESC, name, id
  `;
  const byProject = new Map(projects.map((project) => [project.id, { ...project, collections: [] as CollectionSummary[], requests: [] as RequestSummary[] }]));
  const folders = new Map<string, CollectionSummary>();
  for (const row of rows) {
    const project = byProject.get(row.projectId);
    if (!project || !row.folder) continue;
    const folder = { id: row.id, name: row.name, parentCollectionId: row.parent, importOrder: row.imported?.getTime(),
      children: [], requests: [] };
    folders.set(row.id, folder);
    if (!row.parent) project.collections.push(folder);
  }
  for (const row of rows) {
    const project = byProject.get(row.projectId);
    if (!project) continue;
    const parent = row.parent ? folders.get(row.parent) : undefined;
    if (row.folder) {
      if (parent) parent.children.push(folders.get(row.id)!);
    } else {
      (parent?.requests ?? project.requests).push({ id: row.id, name: row.name, method: row.method,
        incomplete: row.method === null, importOrder: row.imported?.getTime() });
    }
  }
  return [...byProject.values()];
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
