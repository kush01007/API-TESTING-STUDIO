/** Purpose: Verifies the workbench's request snapshots, stale results and scoped API adapters. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRequestDraft, newRequestDraft, RequestDraftError, serializeRequestDraft } from "@/features/playground/request-draft";
import { executePlaygroundRequest } from "@/features/playground/playground-request-client";
import { loadWorkspaceRequest, renameWorkspaceRequest, writeWorkspaceRequest } from "@/features/workspace/workspace-request-client";
import { changeDraft, draftKey, isDirty, receiveReply, renamePersistedTab, reorderRequestTabs, replyIsStale, requestEvidenceKey, savedTabReferences, saveSnapshot, tabFromSaved, type RequestTab } from "@/features/workbench/request-tabs";
import { autoSaveDue, defaultAutoSave, validAutoSave } from "@/features/workbench/auto-save";

import { isWorkbenchReturn, withWorkbenchReturn } from "@/features/account/workbench-return";

const url = "http://127.0.0.1:4000/api/register";
const draft = { ...newRequestDraft(), method: "POST" as const, url };
const tab: RequestTab = { id: "draft", instance: "first-open", projectId: "project", name: "Request", draft, revision: 0 };
const scope = { projectId: "project", collectionId: "folder", requestId: "request" };
const saved = { ...serializeRequestDraft(draft), id: scope.requestId, collectionId: scope.collectionId, name: tab.name, revision: "saved-revision" };
const execution = { kind: "network-error", durationMs: 1, message: "Sandbox unavailable" } as const;

afterEach(() => vi.unstubAllGlobals());

describe("workbench draft and response integration", () => {
  it("accepts only bounded saved-resource tab references for reload restoration", () => {
    const requestId = "9d58b41f-ae92-4eed-9521-cace5eee4a14";
    expect(savedTabReferences({ ids: [requestId, requestId], activeId: requestId })).toEqual({ ids: [requestId], activeId: requestId });
    expect(savedTabReferences({ ids: ["request"], body: "sensitive draft" })).toBeUndefined();
    expect(savedTabReferences({ ids: [scope.requestId], activeId: "fixture-secret" })).toBeUndefined();
  });

  it("reorders tabs while preserving active identity, drafts, responses and dirty state", () => {
    const first = { ...tab, id: "first", dirty: true, reply: { result: execution, environment: "env", revision: 1 } };
    const second = { ...tab, id: "second", draft: { ...draft, url: `${url}?second` }, dirty: false };
    const next = reorderRequestTabs([first, second], "first", "second");
    expect(next.map(({ id }) => id)).toEqual(["second", "first"]);
    expect(next[1]).toBe(first);
    expect(next[1].reply).toBe(first.reply);
    expect(next[1].dirty).toBe(true);
    expect(reorderRequestTabs(next, "missing", "second")).toBe(next);
  });

  it("keeps a later edit and other tabs independent when a captured snapshot saves", () => {
    const opened = tabFromSaved(scope.projectId, saved);
    const touched = changeDraft(opened, { url: url + "?variant=first" });
    const detour = changeDraft(touched, { url: url + "?variant=second" });
    const written = saveSnapshot(detour, touched, { id: saved.id, revision: "next-revision" }, saved.collectionId,
      touched.name, serializeRequestDraft(touched.draft));
    expect(isDirty(opened)).toBe(false);
    expect(isDirty(written)).toBe(true);
    expect(written.draft.url).toContain("second");
    expect(written.saved?.revision).toBe("next-revision");
    expect(isDirty(changeDraft(written, { url: touched.draft.url }))).toBe(false);
    expect(opened.draft.url).toBe(url);
  });

  it("debounces only dirty persisted tabs and ties focus and window saves to the triggered edit", () => {
    const opened = tabFromSaved(scope.projectId, saved);
    const first = changeDraft(opened, { url: url + "?first" }, 10);
    const latest = changeDraft(first, { url: url + "?second" }, 20);
    expect(autoSaveDue(opened, defaultAutoSave)).toBeUndefined();
    expect(autoSaveDue(tab, defaultAutoSave)).toBeUndefined();
    expect(autoSaveDue(first, defaultAutoSave)).toBe(1010);
    expect(autoSaveDue(latest, defaultAutoSave)).toBe(1020);
    expect(autoSaveDue(latest, { mode: "off", delay: 1000 }, latest.revision)).toBeUndefined();
    for (const mode of ["onFocusChange", "onWindowChange"] as const) {
      expect(autoSaveDue(latest, { mode, delay: 1000 }, first.revision)).toBeUndefined();
      expect(autoSaveDue(latest, { mode, delay: 1000 }, latest.revision)).toBe(0);
    }
    expect(validAutoSave({ mode: "afterDelay", delay: 300 })).toBe(true);
    expect(validAutoSave({ mode: "afterDelay", delay: -1 })).toBe(false);
  });

  it("retains a failed edit, avoids repeating it, and blocks Auto Save after a saved revision conflict", () => {
    const opened = tabFromSaved(scope.projectId, saved);
    const edited = changeDraft(opened, { url: url + "?draft" }, 10);
    const failed = { ...edited, saveFailure: { snapshot: draftKey(edited), message: "Temporary failure" } };
    expect(isDirty(failed)).toBe(true);
    expect(autoSaveDue(failed, defaultAutoSave)).toBeUndefined();
    expect(autoSaveDue(changeDraft(failed, { timeout: "6000" }, 20), defaultAutoSave)).toBe(1020);
    const conflict = { ...failed, saveFailure: { ...failed.saveFailure, revisionConflict: saved.revision } };
    expect(autoSaveDue(changeDraft(conflict, { timeout: "6000" }, 20), defaultAutoSave)).toBeUndefined();
  });

  it("renames the saved resource independently while retaining the open configuration draft", () => {
    const opened = tabFromSaved(scope.projectId, saved);
    const edited = changeDraft(opened, { url: url + "?unsaved" });
    const renamed = renamePersistedTab(edited, "Renamed", { previousRevision: saved.revision, revision: "renamed-revision" });
    expect(renamed.saved).toMatchObject({ name: "Renamed", revision: "renamed-revision", content: { url } });
    expect(renamed.draft.url).toBe(url + "?unsaved");
    expect(isDirty(renamed)).toBe(true);
    expect(renamePersistedTab(edited, "Other", { previousRevision: "stale", revision: "ignored" })).toBe(edited);
  });

  it("flags a reply after a request or environment revision changes without overwriting the original reply", () => {
    const sent = { ...tab, reply: { result: execution, environment: "env/revision", revision: 0 } };
    expect(replyIsStale(sent, "env/revision")).toBe(false);
    expect(replyIsStale(sent, "env/updated")).toBe(true);
    const edited = changeDraft(sent, { timeout: "50" });
    expect(replyIsStale(edited, "env/revision")).toBe(true);
    expect(edited.reply?.result).toBe(execution);
  });

  it("does not attach a late response to a different instance of the same reopened saved request", () => {
    const closed = tabFromSaved(scope.projectId, saved);
    const reopened = tabFromSaved(scope.projectId, saved);
    expect(reopened.id).toBe(closed.id);
    expect(receiveReply(reopened, closed, execution, "")).toBe(reopened);
    expect(receiveReply(reopened, reopened, execution, "").reply?.result).toBe(execution);
  });

  it("scopes testing evidence to the request instance, draft revision and execution context without serializing auth", () => {
    const first = { ...tab, draft: { ...tab.draft, auth: { ...tab.draft.auth, value: "fixture-credential" } } };
    const second = { ...first, instance: "reopened" };
    const scope = "workspace/project/environment/revision-1";
    expect(requestEvidenceKey(first, scope)).not.toContain("fixture-credential");
    for (const other of [second, changeDraft(first, { timeout: "200" })]) {
      expect(requestEvidenceKey(other, scope)).not.toBe(requestEvidenceKey(first, scope));
    }
    expect(requestEvidenceKey(first, scope + "-changed")).not.toBe(requestEvidenceKey(first, scope));
    expect(requestEvidenceKey({ ...first, name: "Renamed" }, scope)).toBe(requestEvidenceKey(first, scope));
  });

  it("accepts only the explicit workbench authentication return marker in development", () => {
    expect(isWorkbenchReturn("workbench", true)).toBe(true);
    expect(isWorkbenchReturn("workbench", false)).toBe(false);
    expect(isWorkbenchReturn("//example.test", true)).toBe(false);
    expect(withWorkbenchReturn("/login?password=changed", true)).toBe("/login?password=changed&return=workbench");
  });

  it("keeps unresolved templates and omits literal credentials only from the saved payload", () => {
    const credential = "fixture-secret-for-tests";
    const authored = { ...draft, url: "{{baseUrl}}/api/register", auth: { ...draft.auth, type: "bearer" as const, value: credential },
      headers: [{ id: 0, key: "X-API-Key", value: credential }], queries: [{ id: 0, key: "source", value: "{{source}}" }],
      bodyText: JSON.stringify({ password: credential }) };
    const runtime = buildRequestDraft(authored);
    expect(runtime.url).toContain("source={{source}}");
    expect(runtime.auth).toMatchObject({ type: "bearer", token: credential });
    const persisted = serializeRequestDraft(authored);
    expect(JSON.stringify(persisted)).not.toContain(credential);
    expect(persisted.config).toMatchObject({ needsSecrets: true, queries: [{ key: "source", value: "{{source}}" }] });
    expect(() => buildRequestDraft({ ...authored, bodyText: "{" })).toThrow(RequestDraftError);
  });

  it("distinguishes successful transport of a sandbox HTTP error from transport-level execution errors", async () => {
    const http = { kind: "response", durationMs: 2, statusCode: 422, body: "Unprocessable", headers: [] };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(http)).mockResolvedValueOnce(Response.json(execution, { status: 502 }));
    vi.stubGlobal("fetch", fetch);
    const config = buildRequestDraft(draft);
    const environment = { projectId: "project", environmentId: "env", revision: "revision" };
    await expect(executePlaygroundRequest(config, "workspace", environment)).resolves.toEqual({ result: http, status: 200 });
    await expect(executePlaygroundRequest(config, "workspace", environment)).resolves.toEqual({ result: execution, status: 502 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]).toEqual(["/api/playground/request", expect.objectContaining({
      body: JSON.stringify(config),
      headers: expect.objectContaining({ "x-studio-workspace": "workspace", "x-studio-project": "project", "x-studio-environment": "env", "x-studio-environment-revision": "revision" }),
    })]);
  });

  it("loads and renames only within the selected workspace and uses the last persisted configuration", async () => {
    const read = () => Response.json(saved);
    const wrote = () => Response.json({ id: saved.id, revision: "new-revision" });
    const fetch = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(read()).mockResolvedValueOnce(wrote())
      .mockResolvedValueOnce(Response.json({ message: "Not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await expect(loadWorkspaceRequest("first", scope)).resolves.toEqual(saved);
    await renameWorkspaceRequest("first", scope, "New name");
    await expect(writeWorkspaceRequest("second", scope, "Wrong workspace", saved)).rejects.toMatchObject({ status: 404 });
    expect(fetch.mock.calls[1][0]).toContain("collectionId=folder");
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ ...scope, name: "New name", revision: saved.revision, draft: { url } });
    expect(fetch.mock.calls[2][1].headers["x-studio-workspace"]).toBe("first");
    expect(fetch.mock.calls[3][1].headers["x-studio-workspace"]).toBe("second");
  });
});
