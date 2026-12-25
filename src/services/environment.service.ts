/** Purpose: Persists project-scoped environments and exposes separate public and execution views. */

import "server-only";
import { randomUUID } from "node:crypto";
import type { JsonValue } from "@/engine/types/request.types";
import { publicEnvironmentBindings, validateEnvironmentVariables, type EnvironmentDetails, type EnvironmentScope, type VariableInput } from "@/features/workspace/environment-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { decryptEnvironmentSecret, encryptEnvironmentSecret, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { jsonResponse } from "@/lib/http";
import { projectScope } from "./project.service";
import { recordWorkspaceActivity, workspaceAccess, workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

type VariableRecord = { id: string; name: string; enabled: boolean } &
  ({ type: "text"; value: string } | { type: "secret"; encrypted: EncryptedSecret | null });

const summary = { id: true, name: true, updatedAt: true } as const;
const details = { ...summary, variables: true } as const;
type EnvironmentRecord = { id: string; name: string; updatedAt: Date; variables: unknown };

function validEntry(value: unknown): value is VariableRecord {
  if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" || !("name" in value) || typeof value.name !== "string" ||
      !("enabled" in value) || typeof value.enabled !== "boolean" || !("type" in value)) return false;
  if (value.type === "text") return "value" in value && typeof value.value === "string" && !("encrypted" in value);
  if (value.type !== "secret" || !("encrypted" in value)) return false;
  const encrypted = value.encrypted;
  return encrypted === null || Boolean(encrypted && typeof encrypted === "object" && "iv" in encrypted && typeof encrypted.iv === "string" &&
    "tag" in encrypted && typeof encrypted.tag === "string" && "data" in encrypted && typeof encrypted.data === "string");
}

function rowsOf(payload: unknown): VariableRecord[] {
  if (payload && typeof payload === "object") {
    if ("version" in payload && payload.version === 1 && "entries" in payload && Array.isArray(payload.entries) && payload.entries.every(validEntry)) return payload.entries;
    // The earlier schema reserved a JSON column without a writer. Retain unknown non-empty legacy data.
    if (Object.keys(payload).length === 0) return [];
  }
  throw jsonResponse({ message: "This environment uses an unsupported stored variable format." }, 409);
}

function publicEnvironment(row: EnvironmentRecord): EnvironmentDetails {
  return { id: row.id, name: row.name, updatedAt: row.updatedAt.toISOString(), variables: rowsOf(row.variables).map((entry) => {
    const { id, name, enabled } = entry;
    return entry.type === "secret" ? { id, name, enabled, type: "secret", configured: entry.encrypted !== null }
      : { id, name, enabled, type: "text", value: entry.value };
  }) };
}

function storedEntries(environmentId: string, input: VariableInput[], previous: VariableRecord[] = []) {
  const old = new Map(previous.map((entry) => [entry.id, entry]));
  return input.map((entry): VariableRecord => {
    const previousRow = entry.id && old.get(entry.id);
    if (entry.id && !previousRow) throw new WorkspaceInputError("One of these variables no longer belongs to this environment. Reload it before editing.");
    const id = entry.id ?? randomUUID();
    const { name, enabled } = entry;
    if (entry.type === "text" && typeof entry.value === "string") return { id, name, enabled, type: "text", value: entry.value };
    return { id, name, enabled, type: "secret", encrypted: entry.value !== undefined
      ? encryptEnvironmentSecret(entry.value, environmentId, id) : previousRow && previousRow.type === "secret" ? previousRow.encrypted : null };
  });
}

function environmentScope(workspaceId: string, projectId: string, environmentId: string) {
  return { id: environmentId, projectId, project: projectScope(workspaceId, projectId) };
}

async function projectExists(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {
  if (!await tx.project.findUnique({ where: projectScope(workspaceId, projectId), select: { id: true } })) throw workspaceNotFound();
}

async function findEnvironment(tx: WorkspaceTransaction, workspaceId: string, projectId: string, environmentId: string) {
  const row = await tx.environment.findUnique({ where: environmentScope(workspaceId, projectId, environmentId), select: details });
  if (!row) throw workspaceNotFound();
  return row;
}

export async function listEnvironments(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string) {
  await projectExists(tx, access.id, projectId);
  const [environments, selected] = await Promise.all([
    tx.environment.findMany({ where: { projectId, project: projectScope(access.id, projectId) }, select: summary, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    tx.environmentSelection.findUnique({ where: { userId_projectId: { userId: access.userId, projectId } }, select: { environmentId: true } }),
  ]);
  return { environments, activeId: selected?.environmentId ?? null };
}

export async function readEnvironment(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, id: string) {
  return publicEnvironment(await findEnvironment(tx, access.id, projectId, id));
}

export async function mergeEnvironmentVariables(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string,
  id: string, incoming: VariableInput[], replace: boolean, revision: unknown) {
  const existing = await findEnvironment(tx, access.id, projectId, id);
  requireEnvironmentRevision(existing.updatedAt, revision);
  const previous = rowsOf(existing.variables);
  const byName = new Map(incoming.map((entry) => [entry.name, entry]));
  const next: VariableInput[] = previous.map((entry) => {
    const replacement = byName.get(entry.name);
    byName.delete(entry.name);
    if (replacement && replace) {
      // A blank incoming secret must not silently recover the old encrypted value.
      return replacement.type === "secret" && replacement.value === undefined ? replacement : { ...replacement, id: entry.id };
    }
    return entry.type === "secret" ? { id: entry.id, name: entry.name, type: entry.type, enabled: entry.enabled } : entry;
  });
  const imported = replace ? incoming.length : byName.size;
  if (imported) {
    await updateEnvironment(tx, access, projectId, id, existing.name,
      validateEnvironmentVariables([...next, ...byName.values()]), revision);
  }
  return { id, name: existing.name, imported, skipped: incoming.length - imported };
}

export async function createEnvironment(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, name: string, variables: VariableInput[], sourceId?: string) {
  await projectExists(tx, access.id, projectId);
  const id = randomUUID();
  const entries = sourceId ? rowsOf((await findEnvironment(tx, access.id, projectId, sourceId)).variables).map((entry) =>
    entry.type === "secret" ? { ...entry, id: randomUUID(), encrypted: null } : { ...entry, id: randomUUID() }) : storedEntries(id, variables);
  const created = await tx.environment.create({ data: { id, projectId, name, variables: { version: 1, entries } }, select: details });
  await recordWorkspaceActivity(tx, access, sourceId ? "duplicated" : "created", "environment", id);
  return publicEnvironment(created);
}

export async function updateEnvironment(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, id: string,
  name: string, variables: VariableInput[], revision: unknown) {
  const existing = await findEnvironment(tx, access.id, projectId, id);
  requireEnvironmentRevision(existing.updatedAt, revision);
  const entries = storedEntries(id, variables, rowsOf(existing.variables));
  const updatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1));
  const updated = await tx.environment.update({ where: environmentScope(access.id, projectId, id),
    data: { name, updatedAt, variables: { version: 1, entries } }, select: details });
  await recordWorkspaceActivity(tx, access, "updated", "environment", id);
  if (existing.name !== name) await recordWorkspaceActivity(tx, access, "renamed", "environment", id);
  return publicEnvironment(updated);
}

export async function deleteEnvironment(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, id: string) {
  const deleted = await tx.environment.delete({ where: environmentScope(access.id, projectId, id), select: { id: true } });
  await recordWorkspaceActivity(tx, access, "deleted", "environment", id);
  return deleted;
}

export async function selectEnvironment(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, id: string | null) {
  await projectExists(tx, access.id, projectId);
  const userId = access.userId;
  if (id === null) await tx.environmentSelection.deleteMany({ where: { userId, projectId } });
  else {
    if (!await tx.environment.findUnique({ where: environmentScope(access.id, projectId, id), select: { id: true } })) throw workspaceNotFound();
    await tx.environmentSelection.upsert({ where: { userId_projectId: { userId, projectId } },
      create: { userId, projectId, environmentId: id }, update: { environmentId: id } });
  }
  return { activeId: id };
}

function requireEnvironmentRevision(updatedAt: Date, revision: unknown) {
  if (updatedAt.toISOString() !== revision) throw jsonResponse({ message: "This environment changed. Reload it and try again." }, 409);
}

export async function environmentBindings(tx: WorkspaceTransaction, workspaceId: string, scope: EnvironmentScope, mode: "execute" | "preview", userId: string) {
  await workspaceAccess(tx, workspaceId, userId, mode === "execute" ? "edit" : "view");
  return scopedEnvironmentBindings(tx, workspaceId, scope, mode);
}

/** The caller must first verify access to this scoped environment. */
export async function scopedEnvironmentBindings(tx: WorkspaceTransaction, workspaceId: string, scope: EnvironmentScope, mode: "execute" | "preview") {
  const row = await findEnvironment(tx, workspaceId, scope.projectId, scope.environmentId);
  if (scope.revision !== undefined) requireEnvironmentRevision(row.updatedAt, scope.revision);
  const metadata = publicEnvironment(row);
  const bindings = publicEnvironmentBindings(metadata.variables);
  const values = new Map(bindings.values);
  const secretValues: JsonValue[] = [];
  for (const entry of rowsOf(row.variables)) {
    if (entry.type !== "secret" || !entry.enabled || !entry.encrypted) continue;
    if (mode === "preview") values.set(entry.name, `{{${entry.name}}}`);
    else {
      const secret = decryptEnvironmentSecret(entry.encrypted, row.id, entry.id);
      values.set(entry.name, secret);
      secretValues.push(secret);
    }
  }
  return { bindings: { ...bindings, values, privateValues: new Set(secretValues.filter((value): value is string => typeof value === "string")) },
    secretValues, resolvedEnvironmentRevision: row.updatedAt.toISOString() };
}
