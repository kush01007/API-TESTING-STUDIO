/** Purpose: Verifies the workbench's request snapshots, stale results and scoped API adapters. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRequestDraft, newRequestDraft, RequestDraftError, serializeRequestDraft } from "@/features/playground/request-draft";
import { executePlaygroundRequest } from "@/features/playground/playground-request-client";
import { loadWorkspaceRequest, renameWorkspaceRequest, writeWorkspaceRequest } from "@/features/workspace/workspace-request-client";
import { changeDraft, draftKey, isDirty, receiveReply, renamePersistedTab, reorderRequestTabs, replyIsStale, requestEvidenceKey, savedTabReferences, saveSnapshot, tabFromSaved, restoreSafeDrafts, safeDraftReferences, type RequestTab } from "@/features/workbench/request-tabs";
import { autoSaveDue, defaultAutoSave, validAutoSave } from "@/features/workbench/auto-save";
import { saveLocatedRequest } from "@/features/workbench/request-location";
import { canRetainWorkspaceData, WorkspaceRequestError } from "@/features/workspace/team-client";
import { recoverySnapshot, recoverDrafts } from "@/features/workbench/draft-recovery";
import { canAutoSave } from "@/features/workbench/auto-save";

import { isWorkbenchReturn, withWorkbenchReturn } from "@/features/account/workbench-return";

const url = "http://127.0.0.1:4000/api/register";
const draft = { ...newRequestDraft(), method: "POST" as const, url };
const tab: RequestTab = { id: "draft", instance: "first-open", projectId: "project", name: "Request", draft, revision: 0 };
const scope = { projectId: "project", collectionId: "folder", requestId: "request" };
const saved = { ...serializeRequestDraft(draft), id: scope.requestId, collectionId: scope.collectionId, name: tab.name, revision: "saved-revision" };
const execution = { kind: "network-error", durationMs: 1, message: "Sandbox unavailable" } as const;

afterEach(() => vi.unstubAllGlobals());

describe("workbench draft and response integration", () => {
  it("persists only bounded recovery projections and rejects sensitive or malformed editor data", () => {
    const id = crypto.randomUUID();
    const plain = { ...tab, id, name: "Untitled request", draft: { ...newRequestDraft(), url: "http://localhost:3000/api/users" } };
    const snapshot = recoverySnapshot([plain], id);
    expect(snapshot.items).toEqual([{ id, method: "GET", url: plain.draft.url, timeout: "10000" }]);
    for (const patch of [
      { url: "https://example.com/users?token=fixture" }, { url: "https://example.com/users/fixture" },
      { url: "http://user:fixture@localhost:3000/" }, { url: "https://example.com/#fixture" },
      { bodyText: "fixture" }, { headers: [{ id: 1, key: "Cookie", value: "fixture" }] },
      { auth: { ...plain.draft.auth, value: "fixture" } },
    ]) expect(recoverySnapshot([changeDraft(plain, patch)]).items).toHaveLength(0);
    const restored = recoverDrafts({ items: [{ ...snapshot.items[0], headers: [{ value: "fixture" }] }] }, "other", []);
    expect(restored.tabs[0].draft.headers).toEqual([]);
    expect(restored.tabs[0].projectId).toBe("other");
    expect(recoverDrafts({ items: [{ ...snapshot.items[0], method: "unsafe" }] }, "other", []).tabs).toHaveLength(0);
    expect(recoverDrafts({ items: Array(11).fill(snapshot.items[0]) }, "other", []).tabs).toHaveLength(0);
  });

  it("keeps the server version on a revision conflict and pauses Auto Save for recovered changes", () => {
    const original = tabFromSaved("project", { ...saved, id: crypto.randomUUID(), revision: "2026-01-01T00:00:00.000Z" });
    const edited = changeDraft(original, { timeout: "5000" });
    const snapshot = recoverySnapshot([edited]);
    expect(snapshot.items[0].url).toBeUndefined();
    const recovered = recoverDrafts(snapshot, "project", [original]).tabs[0];
    expect(recovered.draft.timeout).toBe("5000");
    expect(canAutoSave(recovered)).toBe(false);
    expect(canAutoSave(changeDraft(recovered, { timeout: "6000" }))).toBe(true);
    const latest = { ...original, saved: { ...original.saved!, revision: "2026-01-02T00:00:00.000Z" } };
    expect(recoverDrafts(snapshot, "project", [latest])).toMatchObject({ tabs: [latest], conflict: true });
  });
  it("retains only safe blank request settings and ignores untrusted storage fields", () => {
    const blank = { ...tab, name: "Untitled request", draft: { ...newRequestDraft(), method: "POST" as const, timeout: "2000" } };
    const safe = safeDraftReferences([blank, tab, changeDraft(blank, { bodyText: "private" }), changeDraft(blank, { url })]);
    expect(safe).toEqual([{ method: "POST", timeout: "2000" }]);
    const restored = restoreSafeDrafts([{ ...safe[0], url, headers: [{ key: "Authorization", value: "private" }] }, { method: "INVALID", timeout: "1" }], "project");
    expect(restored).toHaveLength(1);
    expect(restored[0].draft).toEqual(blank.draft);
  });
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

  it("retains scoped dashboard data only on transient failures", () => {
    for (const status of [400, 401, 403, 404, 409]) {
      expect(canRetainWorkspaceData(new WorkspaceRequestError("Rejected", status))).toBe(false);
    }
    for (const status of [429, 500, 503]) {
      expect(canRetainWorkspaceData(new WorkspaceRequestError("Temporary", status))).toBe(true);
    }
    expect(canRetainWorkspaceData(new TypeError("Network unavailable"))).toBe(true);
  });

  it("flags a reply after a request or environment revision changes without overwriting the original reply", () => {
    const sent = { ...tab, reply: { result: execution, environment: "env/revision", revision: 0 } };
    expect(replyIsStale(sent, "env/revision")).toBe(false);
    expect(replyIsStale(sent, "env/updated")).toBe(true);
    expect(replyIsStale(sent, "local-device/env/revision")).toBe(true);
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

  it("Auto Saves a saved GET changed to DELETE with the same unresolved URL and scoped revision", async () => {
    const template = "{{baseUrl}}/v1/resource";
    const opened = tabFromSaved(scope.projectId, { ...saved, method: "GET", url: template });
    const edited = changeDraft(opened, { method: "DELETE" }, 50);
    expect(autoSaveDue(edited, defaultAutoSave)).toBe(1050);
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: saved.id, revision: "next-revision" }));
    vi.stubGlobal("fetch", fetch);
    const content = serializeRequestDraft(edited.draft);
    const written = await writeWorkspaceRequest("workspace", scope, edited.name, content, edited.saved?.revision);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ ...scope, revision: saved.revision, draft: { method: "DELETE", url: template } });
    expect(isDirty(saveSnapshot(edited, edited, written, saved.collectionId, edited.name, content))).toBe(false);
  });

  it("keeps authored template components independent of execution query encoding", () => {
    const template = "http://{{host}}:{{port}}/v1/{{id}}?source={{source}}";
    const authored = { ...draft, method: "DELETE" as const, url: template, queries: [{ id: 0, key: "filter", value: "{{filter}}" }] };
    expect(serializeRequestDraft(authored)).toMatchObject({ url: template, config: { queries: [{ key: "filter", value: "{{filter}}" }] } });
    expect(buildRequestDraft(authored).url).toBe(template + "&filter={{filter}}");
    const partial = { ...authored, url: "{{baseUrl}/v1/resource" };
    expect(serializeRequestDraft(partial).url).toBe(partial.url);
    expect(() => buildRequestDraft(partial)).toThrow(expect.objectContaining({ field: "url" }));
  });

  it("Auto Saves uneven rows and unfinished body text and reopens a draft with a blank URL", () => {
    const opened = tabFromSaved(scope.projectId, saved);
    const edited = changeDraft(opened, { url: "", bodyText: '{ "message": ',
      headers: [{ id: 0, key: "", value: "still typing" }], queries: [{ id: 0, key: "filter", value: "{{part" }] }, 20);
    expect(autoSaveDue(edited, defaultAutoSave)).toBe(1020);
    const content = serializeRequestDraft(edited.draft);
    const reopened = tabFromSaved(scope.projectId, { ...saved, ...content });
    expect(reopened.draft).toEqual(edited.draft);
    expect(isDirty(reopened)).toBe(false);
    expect(() => buildRequestDraft(reopened.draft)).toThrow(expect.objectContaining({ field: "url" }));
    expect(() => buildRequestDraft({ ...draft, bodyText: edited.draft.bodyText })).toThrow(expect.objectContaining({ field: "body" }));
    expect(() => buildRequestDraft({ ...draft, headers: edited.draft.headers })).toThrow(expect.objectContaining({ field: "headers" }));
    expect(() => buildRequestDraft({ ...draft, queries: edited.draft.queries })).toThrow(expect.objectContaining({ field: "params" }));
    const head = { ...edited.draft, method: "HEAD" as const };
    expect(serializeRequestDraft(head).config.bodyText).toBe(edited.draft.bodyText);
    expect(buildRequestDraft({ ...head, url, headers: [], queries: [] }).body).toBeUndefined();
  });

  it("keeps only recognized credential references in unfinished drafts", () => {
    const partial = { ...draft, url: "http://?api_key=fixture-literal&next={{part",
      bodyText: '{"pass\\u0077ord":"draft-credential',
      headers: [{ id: 0, key: "X-Trace", value: "draft-credential" }, { id: 1, key: "Authorization", value: "Bearer {{token}}" }] };
    const content = serializeRequestDraft(partial);
    expect(content).toMatchObject({ url: "http://?api_key=&next={{part", config: { bodyText: "", needsSecrets: true,
      headers: [{ key: "X-Trace", value: "" }, { key: "Authorization", value: "Bearer {{token}}" }] } });
    expect(JSON.stringify(content)).not.toContain("fixture-literal");
    expect(JSON.stringify(content)).not.toContain("draft-credential");
    expect(() => serializeRequestDraft({ ...draft, url: "http://user:fixture-literal@" })).toThrow("Remove login credentials");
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

  it("loads and renames only within the selected workspace using a revision-checked name-only update", async () => {
    const read = () => Response.json(saved);
    const wrote = () => Response.json({ id: saved.id, revision: "new-revision" });
    const fetch = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(read()).mockResolvedValueOnce(wrote())
      .mockResolvedValueOnce(Response.json({ message: "Not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await expect(loadWorkspaceRequest("first", scope)).resolves.toEqual(saved);
    await renameWorkspaceRequest("first", scope, "New name");
    await expect(writeWorkspaceRequest("second", scope, "Wrong workspace", saved, saved.revision)).rejects.toMatchObject({ status: 404 });
    expect(fetch.mock.calls[1][0]).toContain("collectionId=folder");
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ ...scope, name: "New name", revision: saved.revision });
    expect(fetch.mock.calls[2][1].headers["x-studio-workspace"]).toBe("first");
    expect(fetch.mock.calls[3][1].headers["x-studio-workspace"]).toBe("second");
  });

  it("does not retry a moved request against a newer revision", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ message: "Not found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...saved, collectionId: "new-folder", revision: "competing-revision" }));
    vi.stubGlobal("fetch", fetch);
    await expect(saveLocatedRequest("workspace", scope.projectId, saved.id, scope.collectionId, saved.name, saved, saved.revision))
      .rejects.toMatchObject({ status: 409, code: "request-revision-conflict" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toContain("lookup=project");
  });

  it.each([
    [{ code: "request-missing" }, "request-missing"],
    [{}, "request-inaccessible"],
  ])("keeps missing and inaccessible requests distinct from conflicts", async (payload, code) => {
    const fetch = vi.fn().mockImplementationOnce(() => Response.json({ message: "Not found" }, { status: 404 }))
      .mockImplementationOnce(() => Response.json({ message: "Not found", ...payload }, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await expect(saveLocatedRequest("workspace", scope.projectId, saved.id, scope.collectionId, saved.name, saved, saved.revision))
      .rejects.toMatchObject({ status: 404, code });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
