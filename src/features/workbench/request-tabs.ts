/** Purpose: Tracks independent drafts and captured responses for open request tabs. */

import type { JsonEditorSessionRef } from "@/features/playground/workspace-code";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { newRequestDraft, type DraftField, type RequestDraft } from "@/features/playground/request-draft";
import { editorValues, savedRequestContent, type SavedDraft, type SavedRequest } from "@/features/workspace/workspace-data";

export type RequestSection = "headers" | "params" | "path" | "cookies" | "body" | "auth";
export type ResponseSection = "body" | "headers" | "cookies" | "raw" | "preview" | "diagnostics";

export type RequestTab = {
  id: string; instance: string; projectId: string; folderId?: string; savedId?: string;
  name: string; draft: RequestDraft; baseline?: string; revision: number; needsSecrets?: boolean;
  saved?: { name: string; revision: string; content?: SavedDraft };
  incomplete?: boolean;
  editedAt?: number;
  saveFailure?: { snapshot: string; message: string; field?: DraftField; revisionConflict?: string };
  imported?: ImportedOperation;
  requestSection?: RequestSection; responseSection?: ResponseSection;
  responsePretty?: boolean;
  responseSearch?: string;
  /** In-memory editor state only, discarded with the open tab. */
  bodyEditorSessionRef?: JsonEditorSessionRef;
  sourceEditorSessions?: Record<"text" | "xml" | "html", JsonEditorSessionRef>;
  reply?: { result: RequestExecutionResult; revision: number; environment: string };
};

export function editorSessions() {
  return { bodyEditorSessionRef: { current: null }, sourceEditorSessions: { text: { current: null }, xml: { current: null }, html: { current: null } } };
}

/** Reorders tab snapshots without changing per-tab request or result state. */
export function reorderRequestTabs<T extends { id: string }>(tabs: T[], sourceId: string, targetId: string): T[] {
  const source = tabs.findIndex(({ id }) => id === sourceId);
  const target = tabs.findIndex(({ id }) => id === targetId);
  if (source < 0 || target < 0 || source === target) return tabs;
  const next = [...tabs];
  const [moved] = next.splice(source, 1);
  next.splice(target, 0, moved);
  return next;
}

/** Parses the allowlisted, non-sensitive references used to restore saved editor tabs. */
export function savedTabReferences(value: unknown): { ids: string[]; activeId?: string } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const state = value as { ids?: unknown; activeId?: unknown };
  const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
  if (!Array.isArray(state.ids) || state.ids.length > 50 || !state.ids.every(validId) || state.activeId !== undefined && !validId(state.activeId)) return undefined;
  return { ids: [...new Set(state.ids)], ...(state.activeId ? { activeId: state.activeId } : {}) };
}

export function draftKey({ draft, name }: Pick<RequestTab, "draft" | "name">) {
  return JSON.stringify([name, draft], (key, value) => key === "base64" ? undefined : value);
}

export function isDirty(tab: RequestTab) { return tab.baseline !== draftKey(tab); }

export function tabFromSaved(projectId: string, saved: SavedRequest): RequestTab {
  const content = savedRequestContent(saved);
  const tab = { id: saved.id, instance: crypto.randomUUID(), projectId, folderId: saved.collectionId ?? undefined,
    savedId: saved.id, name: saved.name, draft: content ? editorValues(content) : newRequestDraft(), revision: 0,
    needsSecrets: content?.config.needsSecrets, incomplete: !content, saved: { name: saved.name, revision: saved.revision, content } };
  return { ...tab, baseline: draftKey(tab) };
}

export function changeDraft(tab: RequestTab, patch: Partial<RequestDraft>, editedAt = Date.now()): RequestTab {
  const draft = { ...tab.draft, ...patch };
  return draftKey({ ...tab, draft }) === draftKey(tab) ? tab : { ...tab, draft, revision: tab.revision + 1, editedAt };
}

export function saveSnapshot(tab: RequestTab, snapshot: RequestTab, written: { id: string; revision: string }, folderId: string | null | undefined,
  name: string, content?: SavedDraft): RequestTab {
  if (tab.instance !== snapshot.instance) return tab;
  return { ...tab, savedId: written.id, folderId: folderId ?? undefined, needsSecrets: content?.config.needsSecrets, incomplete: !content,
    name: tab.name === snapshot.name ? name : tab.name, baseline: draftKey({ ...snapshot, name }),
    saved: { name, revision: written.revision, content }, saveFailure: undefined };
}

export function renamePersistedTab(tab: RequestTab, name: string, rename: { revision: string; previousRevision: string }): RequestTab {
  if (!tab.saved || !tab.baseline || tab.saved.revision !== rename.previousRevision) return tab;
  const [oldName, draft]: [string, RequestDraft] = JSON.parse(tab.baseline);
  return { ...tab, name: tab.name === oldName ? name : tab.name, baseline: draftKey({ name, draft }),
    saved: { ...tab.saved, name, revision: rename.revision }, saveFailure: undefined };
}

export function currentSaveFailure(tab: RequestTab) {
  const failure = tab.saveFailure;
  return failure && (failure.snapshot === draftKey(tab) || (failure.revisionConflict && failure.revisionConflict === tab.saved?.revision))
    ? failure : undefined;
}

export function receiveReply(tab: RequestTab, request: RequestTab, result: RequestExecutionResult, environment: string): RequestTab {
  if (tab.instance !== request.instance) return tab;
  return { ...tab, reply: { result, revision: request.revision, environment } };
}

export function replyIsStale(tab: RequestTab, environment: string) {
  return Boolean(tab.reply && (tab.reply.revision !== tab.revision || tab.reply.environment !== environment));
}

export function requestEvidenceKey(tab: RequestTab, scopeKey: string) {
  return JSON.stringify([tab.instance, tab.revision, scopeKey]);
}
