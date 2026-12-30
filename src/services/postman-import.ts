/** Purpose: Saves selected Postman items inside the authorized workspace mutation boundary. */

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { validateEnvironmentVariables } from "@/features/workspace/environment-data";
import { idOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { postmanLeaves, type PostmanDocument, type PostmanNode } from "@/lib/imports/postman-source";
import { collectionScope } from "./collection.service";
import { requestData } from "./endpoint.service";
import { createEnvironment, listEnvironments, mergeEnvironmentVariables, readEnvironment } from "./environment.service";
import { projectScope } from "./project.service";
import { workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

export function nextImportName(base: string, used: Set<string>) {
  let name = base;
  for (let index = 2; used.has(name.toLowerCase()); index++) {
    const suffix = " (" + index + ")";
    name = base.slice(0, 100 - suffix.length).toWellFormed() + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

export function requirePostmanProject(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string) {
  return tx.project.findUnique({ where: projectScope(access.id, projectId), select: { id: true } }).then((project) => {
    if (!project) throw workspaceNotFound();
  });
}

export async function previewDestination(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, environmentId: string | null) {
  const { environments } = await listEnvironments(tx, access, projectId);
  const environment = environmentId ? await readEnvironment(tx, access, projectId, environmentId) : undefined;
  return { environments, destination: environment && {
    name: environment.name, revision: environment.updatedAt, names: environment.variables.map(({ name }) => name),
  } };
}

type Selection = ReadonlySet<string>;
type ImportReply = { name?: string; id?: string; requests?: number; folders?: number; imported?: number; skipped?: number; alreadyApplied?: boolean };

export function selectedPostmanItems(value: unknown, eligible: readonly string[]): Selection {
  if (!Array.isArray(value) || !value.length || value.length > 200) throw new WorkspaceInputError("Select eligible Postman items to import.");
  const ids = new Set(eligible);
  const selection = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || !ids.has(id) || selection.has(id)) throw new WorkspaceInputError("The selection contains a duplicate or an unavailable source item. Preview the export again.");
    selection.add(id);
  }
  return selection;
}

export function selectedPostmanTree(nodes: readonly PostmanNode[], selection: Selection): PostmanNode[] {
  return nodes.flatMap((node): PostmanNode[] => {
    if (node.kind === "request") return selection.has(node.id) ? [node] : [];
    const children = selectedPostmanTree(node.children, selection);
    return children.length || (!node.children.length && selection.has(node.id)) ? [{ ...node, children }] : [];
  });
}

async function saveCollection(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, document: Extract<PostmanDocument, { kind: "collection" }>,
  input: Record<string, unknown>): Promise<ImportReply> {
  const parent = optionalId(input.folderId);
  if (input.container !== true && input.container !== false || input.container && parent) throw new WorkspaceInputError("Choose one collection destination.");
  if (parent && !await tx.collection.findUnique({ where: collectionScope(access.id, projectId, parent), select: { id: true } })) throw workspaceNotFound();
  const emptyContainer = document.nodes.length === 0 && input.container === true && Array.isArray(input.selected) && input.selected.length === 0;
  const selection = emptyContainer ? new Set<string>() : selectedPostmanItems(input.selected, postmanLeaves(document.nodes));
  const tree = selectedPostmanTree(document.nodes, selection);
  const [existingFolders, existingRequests] = await Promise.all([
    tx.collection.findMany({ where: { projectId, parentCollectionId: parent }, select: { name: true } }),
    tx.savedRequest.findMany({ where: { projectId, collectionId: parent }, select: { name: true } }),
  ]);
  const folders: Prisma.CollectionCreateManyInput[] = [];
  const requests: Prisma.SavedRequestCreateManyInput[] = [];
  const activity: Prisma.WorkspaceActivityCreateManyInput[] = [];
  const instant = Date.now();
  function orderedActivity(id: string, resourceType: string) {
    const createdAt = new Date(instant + activity.length);
    activity.push({ workspaceId: access.id, actorId: access.userId, action: "imported", resourceId: id, resourceType, createdAt });
    return createdAt;
  }
  function addFolder(base: string, parentCollectionId: string | null, names: Set<string>) {
    const id = randomUUID();
    const name = nextImportName(base, names);
    folders.push({ id, name, projectId, parentCollectionId, createdAt: orderedActivity(id, "collection") });
    return { id, name };
  }
  function addTree(nodes: PostmanNode[], parentId: string | null, folderNames = new Set<string>(), requestNames = new Set<string>()) {
    for (const node of nodes) {
      if (node.kind === "folder") {
        addTree(node.children, addFolder(node.name, parentId, folderNames).id);
      } else if (node.draft) {
        const id = randomUUID();
        const name = nextImportName(node.name, requestNames);
        const data = requestData(name, node.draft);
        requests.push({ id, projectId, collectionId: parentId, ...data,
          config: { ...data.config, inventory: { kind: "Postman" } }, createdAt: orderedActivity(id, "saved request") });
      }
    }
  }
  const folderNames = new Set(existingFolders.map(({ name }) => name.toLowerCase()));
  const container = input.container ? addFolder(document.name, null, folderNames) : undefined;
  if (container) addTree(tree, container.id);
  else addTree(tree, parent, folderNames, new Set(existingRequests.map(({ name }) => name.toLowerCase())));
  // Postgres checks the self references at the end of this INSERT. The workspace
  // lock prevents simultaneous Explorer writes from racing the name allocation.
  if (folders.length) await tx.collection.createMany({ data: folders });
  if (requests.length) await tx.savedRequest.createMany({ data: requests });
  await tx.workspaceActivity.createMany({ data: activity });
  return { ...container, requests: requests.length, folders: folders.length };
}

async function saveVariables(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, document: PostmanDocument,
  input: Record<string, unknown>): Promise<ImportReply> {
  const selection = selectedPostmanItems(input.selected, document.variables.filter(({ value }) => value).map(({ id }) => id));
  if (typeof input.storeSecrets !== "boolean" || typeof input.replace !== "boolean") throw new WorkspaceInputError("Confirm the variable conflict and secret policies.");
  const variables = validateEnvironmentVariables(document.variables.flatMap(({ id, value }) => {
    if (!value || !selection.has(id)) return [];
    return [value.type === "secret" && !input.storeSecrets ? { ...value, value: undefined } : value];
  }));
  const id = optionalId(input.environmentId);
  if (id) return mergeEnvironmentVariables(tx, access, projectId, id, variables, input.replace, input.revision);
  if (input.replace) throw new WorkspaceInputError("Replacement requires an existing environment.");
  const { environments } = await listEnvironments(tx, access, projectId);
  const name = nextImportName(document.name, new Set(environments.map((entry) => entry.name.toLowerCase())));
  const saved = await createEnvironment(tx, access, projectId, name, variables);
  return { id: saved.id, name, imported: variables.length, skipped: 0 };
}

export async function importPostman(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, document: PostmanDocument,
  input: Record<string, unknown>): Promise<ImportReply> {
  await requirePostmanProject(tx, access, projectId);
  const operation = input.mode;
  if (operation !== "collection" && operation !== "variables" || operation === "collection" && document.kind !== "collection") {
    throw new WorkspaceInputError("Choose the import action that matches this document.");
  }
  // An activity receipt committed in the same transaction handles retries across
  // instances without storing source JSON, mappings or credential-derived hashes.
  const hash = createHash("sha256").update(JSON.stringify([access.id, access.userId, projectId, operation, idOf(input.importId)])).digest("hex");
  const receipt = [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-");
  if (await tx.workspaceActivity.findUnique({ where: { id: receipt, workspaceId: access.id }, select: { id: true } })) return { alreadyApplied: true };
  const result = operation === "collection" && document.kind === "collection"
    ? await saveCollection(tx, access, projectId, document, input) : await saveVariables(tx, access, projectId, document, input);
  await tx.workspaceActivity.create({ data: { id: receipt, workspaceId: access.id, actorId: access.userId, action: "imported",
    resourceType: operation === "collection" ? "Postman collection" : "Postman variables", resourceId: result.id ?? projectId } });
  return result;
}
