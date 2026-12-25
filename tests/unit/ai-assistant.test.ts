/** Purpose: Verifies scoped conversation mutations, context minimization and streamed structured replies. */

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { assistantInstruction, assistantSchema, convertAssistantReply, publicAssistantPreview, validateAssistantProposal } from "@/ai/chatbot";
import { defaultWorkspaceAi, effectiveAi, sharingPolicy } from "@/services/ai-settings";
import { aiProvider, openRouter } from "@/ai/client";
import type { AssistantTurn } from "@/ai/assistant-data";
import { resolveAssistantContext } from "@/services/assistant-context";
import { mutateAssistant, readAssistant, retainAssistantTurns, sendAssistant } from "@/services/assistant";
import type { WorkspaceTransaction } from "@/services/workspace-access";

const { tx, access, createRequest, checkQuota, settle, workspaceCheck } = vi.hoisted(() => {
  const tx = { project: { findFirst: vi.fn() }, aiConversation: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(),
    updateMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn(), findMany: vi.fn() }, workspaceAi: { findUnique: vi.fn() },
    testRun: { findFirst: vi.fn() } };
  return { tx, access: { role: "OWNER" }, createRequest: vi.fn(), checkQuota: vi.fn(), settle: vi.fn(), workspaceCheck: vi.fn() };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ workspaceDb: () => tx }));
vi.mock("@/services/workspace-access", () => ({ inWorkspace: async (_workspace: string, _actor: string, permission: string,
  action: (client: typeof tx, role: typeof access) => unknown) => { workspaceCheck(permission); return action(tx, access); },
workspaceNotFound: () => new Response(null, { status: 404 }) }));
vi.mock("@/services/endpoint.service", () => ({ createSavedRequest: createRequest, getSavedRequest: vi.fn() }));
vi.mock("@/services/ai-settings", async (original) => ({ ...await original<typeof import("@/services/ai-settings")>(),
  reserveAiUsage: checkQuota, finishAiUsage: settle }));

const scope = { actorId: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID() };
const id = randomUUID(), model = { id: "fixture/test:free", prompt: 0, completion: 0, context: 128_000 };
const native = { method: "GET", url: "{{baseUrl}}/health" };
const reply = { answer: "Observed an HTTP 200.", proposals: [{ kind: "request", title: "Health check", summary: "Review status.", json: JSON.stringify(native) }] };
const input = { key: "fixture", model, instruction: assistantInstruction, schema: assistantSchema, context: {}, maxTokens: 100, zeroRetention: true };

beforeEach(() => {
  vi.clearAllMocks();
  tx.project.findFirst.mockResolvedValue({ id: scope.projectId });
  tx.workspaceAi.findUnique.mockResolvedValue({ enabled: true, model: model.id, updatedAt: new Date() });
  vi.stubEnv("STUDIO_AI_ENABLED", "true");
  vi.stubEnv("OPENROUTER_API_KEY", "fixture-only");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

test("parses provider SSE progress and usage before exposing a completed structured reply", async () => {
  const content = JSON.stringify(reply);
  const frames = [{ choices: [{ delta: { content: content.slice(0, 30) } }] },
    { model: model.id, choices: [{ delta: { content: content.slice(30) }, finish_reason: "stop" }] },
    { choices: [], usage: { total_tokens: 102, cost: 0.000012 } }];
  const stream = frames.map((frame) => `data: ${JSON.stringify(frame)}\r\n\r\n`).join("") + "data: [DONE]\n\n";
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { headers: { "Content-Type": "text/event-stream" } }));
  const onProgress = vi.fn();
  await expect(openRouter(fetcher).complete({ ...input, onProgress })).resolves.toEqual({ content: reply, usage: { tokens: 102, microdollars: 12 } });
  expect(onProgress.mock.calls).toEqual([[30], [content.length]]);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ stream: true, provider: { allow_fallbacks: false, zdr: true } });
});

test("rejects partial streams, retaining observed usage without exposing raw model output", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: {"choices":[],"usage":{"total_tokens":23}}\n\n',
    { headers: { "Content-Type": "text/event-stream" } }));
  await expect(openRouter(fetcher).complete({ ...input, onProgress: vi.fn() })).rejects.toMatchObject({ status: 502, usage: { tokens: 23 } });
});

test("streams only completed redacted prose and leaves code and proposals for final validation", () => {
  const start = '{"answer":"HTTP 503 was observed. token=fixture-private-secret';
  expect(publicAssistantPreview(start)).toBe("HTTP 503 was observed.");
  const end = JSON.stringify({ answer: "HTTP 503 was observed. token=fixture-private-secret\n\n```json\n{\"sample\":true}\n```", proposals: [{ secret: "raw-proposal" }] });
  expect(publicAssistantPreview(end)).toBe("HTTP 503 was observed. token=[redacted]");
  expect(publicAssistantPreview('{"proposals":[],"answer":"No first field"}')).toBe("");
});

test("uses deployment defaults for unconfigured workspaces and preserves explicit disables", () => {
  vi.stubEnv("OPENROUTER_MODEL", model.id);
  expect(defaultWorkspaceAi(null)).toBe(true);
  expect(effectiveAi(null, "TEAM")).toMatchObject({ enabled: true, allowEditors: true });
  const explicit = { enabled: false, zeroRetention: true } as Parameters<typeof effectiveAi>[0];
  expect(effectiveAi(explicit, "PERSONAL")).toMatchObject({ enabled: false, zeroRetention: true });
  vi.stubEnv("OPENROUTER_API_KEY", "");
  expect(defaultWorkspaceAi(null)).toBe(false);
});

test("minimizes attached values and authorizes historical context under the exact project", async () => {
  tx.testRun.findFirst.mockResolvedValue(null);
  const client = tx as unknown as WorkspaceTransaction;
  const { context } = await resolveAssistantContext(client, scope.workspaceId, scope.projectId, [
    { kind: "draft", value: { method: "POST", url: "https://internal.example.test/health?customer=private", body: { key: "never-share-value" } } },
    { kind: "response", value: { kind: "response", statusCode: 400, body: { token: "not-sent", message: "hidden-value" } } },
  ]);
  expect(context[1].evidence).toMatchObject({ statusCode: 400, responseShape: { message: "string" } });
  expect(JSON.stringify(context)).not.toMatch(/internal\.example\.test|private|never-share-value|not-sent|hidden-value/);
  await expect(resolveAssistantContext(client, scope.workspaceId, scope.projectId, [{ kind: "execution", id }])).rejects.toMatchObject({ status: 404 });
  expect(tx.testRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id, projectId: scope.projectId, project: { workspaceId: scope.workspaceId } } }));
});

test("sanitizes replies and validates native proposals without accepting fabricated origins or literal credentials", () => {
  const result = convertAssistantReply({ ...reply, answer: "token=fixture-private-key was removed" });
  expect(result.answer).not.toContain("fixture-private-key");
  expect(result.proposals[0].data).toMatchObject(native);
  expect(validateAssistantProposal("request", { ...native, auth: { type: "bearer", token: "{{testToken}}" } }, true)).toMatchObject(native);
  expect(() => validateAssistantProposal("request", { ...native, url: "https://elsewhere.example/" }, true)).toThrow();
  expect(() => validateAssistantProposal("request", { ...native, headers: { Authorization: "Bearer fixture-private-key" } })).toThrow();
  expect(() => validateAssistantProposal("assertions", { request: native, assertions: [{ type: "status", expected: "ok" }] })).toThrow();
});

test("restricts stored chat to the actor and compares the version before any native mutation", async () => {
  const turn: AssistantTurn = { ...convertAssistantReply(reply), id: randomUUID(), user: "Health check", model: model.id, attachments: [], createdAt: "" };
  const row = { ...scope, id, title: "Health", turns: [turn], version: 2, updatedAt: new Date() };
  tx.aiConversation.findFirst.mockResolvedValue(row);
  const api = await readAssistant(scope, new URLSearchParams({ id }), new AbortController().signal);
  expect(api).toMatchObject({ chat: { turns: [turn] } });
  expect(workspaceCheck).toHaveBeenCalledWith("edit");
  expect(tx.aiConversation.findFirst).toHaveBeenCalledWith({ where: { ...scope, id, updatedAt: { gte: expect.any(Date) } } });
  const action = { action: "apply", id, version: 2, turnId: turn.id, proposalId: turn.proposals[0].id };
  await expect(mutateAssistant(scope, { ...action, version: 1, confirm: true })).rejects.toMatchObject({ status: 409 });
  await expect(mutateAssistant(scope, action)).rejects.toThrow("Review and confirm");
  expect(createRequest).not.toHaveBeenCalled();
  createRequest.mockResolvedValue({ id: randomUUID() });
  tx.aiConversation.update.mockImplementation(({ data }) => ({ ...row, version: 3, turns: data.turns }));
  const applied = await mutateAssistant(scope, { ...action, confirm: true });
  expect(applied).toMatchObject({ chat: { version: 3 }, result: { kind: "request" } });
  tx.aiConversation.findFirst.mockResolvedValue({ ...row, version: 3, turns: applied.chat!.turns });
  await mutateAssistant(scope, { ...action, version: 3, confirm: true });
  expect(createRequest).toHaveBeenCalledTimes(1);
  expect(retainAssistantTurns(Array.from({ length: 30 }, () => turn))).toHaveLength(20);
});

function chatConsent() {
  const policy = sharingPolicy(access as unknown as import("@/services/workspace-access").WorkspaceAccess,
    { enabled: true, model: model.id, updatedAt: nowForConsent } as import("@/generated/prisma/client").WorkspaceAi, scope.projectId);
  return policy.policy + ":chat";
}
const nowForConsent = new Date();

test("a denied shared quota or cancelled send releases its chat lease without writing a reply", async () => {
  const operation = randomUUID();
  const action = { id, operation, version: 0, prompt: "Suggest assertions", attachments: [], consent: chatConsent() };
  const now = nowForConsent;
  tx.workspaceAi.findUnique.mockResolvedValue({ enabled: true, model: model.id, updatedAt: now });
  tx.aiConversation.findFirst.mockResolvedValue({ ...scope, id, turns: [], version: 0, updatedAt: now });
  tx.aiConversation.updateMany.mockResolvedValue({ count: 1 });
  vi.spyOn(aiProvider, "models").mockResolvedValue([model]);
  const provider = vi.spyOn(aiProvider, "complete").mockResolvedValue({ content: reply, usage: { tokens: 12 } });
  checkQuota.mockRejectedValueOnce(new Response(null, { status: 429 }));
  await expect(sendAssistant(scope, action, new AbortController().signal, vi.fn())).rejects.toMatchObject({ status: 429 });
  expect(provider).not.toHaveBeenCalled();
  expect(tx.aiConversation.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ pendingId: null }) }));
  const controller = new AbortController();
  checkQuota.mockResolvedValueOnce({ id: "reservation" });
  provider.mockImplementationOnce(async ({ onDispatch }) => { onDispatch?.(); controller.abort(); return { content: reply, usage: { tokens: 12 } }; });
  await expect(sendAssistant(scope, action, controller.signal, vi.fn())).rejects.toMatchObject({ name: "AbortError" });
  expect(settle).toHaveBeenCalledWith("reservation", "cancelled", { tokens: 12 });
  expect(tx.aiConversation.updateMany.mock.calls.some(([args]) => "turns" in args.data)).toBe(false);
});

test("releases a reservation without charging when the workspace disables AI before dispatch", async () => {
  const row = { enabled: true, model: model.id, updatedAt: nowForConsent };
  tx.workspaceAi.findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, enabled: false });
  tx.aiConversation.findFirst.mockResolvedValue({ ...scope, id, turns: [], version: 0, updatedAt: nowForConsent });
  tx.aiConversation.updateMany.mockResolvedValue({ count: 1 });
  vi.spyOn(aiProvider, "models").mockResolvedValue([model]);
  const complete = vi.spyOn(aiProvider, "complete");
  checkQuota.mockResolvedValueOnce({ id: "reservation" });
  await expect(sendAssistant(scope, { id, operation: randomUUID(), version: 0, prompt: "Review", attachments: [], consent: chatConsent() },
    new AbortController().signal, vi.fn())).rejects.toMatchObject({ status: 409 });
  expect(complete).not.toHaveBeenCalled();
  expect(settle).toHaveBeenCalledWith("reservation", "released", undefined);
});

test("clearing a shared claim aborts the provider even while the original response stays connected", async () => {
  const now = nowForConsent;
  tx.workspaceAi.findUnique.mockResolvedValue({ enabled: true, model: model.id, updatedAt: now });
  tx.aiConversation.findFirst.mockResolvedValueOnce({ ...scope, id, turns: [], version: 0, updatedAt: now })
    .mockResolvedValueOnce({ id }).mockResolvedValueOnce(null);
  tx.aiConversation.updateMany.mockResolvedValue({ count: 1 });
  checkQuota.mockResolvedValueOnce({ id: "reservation" });
  vi.spyOn(aiProvider, "models").mockResolvedValue([model]);
  vi.spyOn(aiProvider, "complete").mockImplementation(({ signal, onDispatch }) => new Promise((_resolve, reject) => {
    onDispatch?.();
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const connected = new AbortController();
  await expect(sendAssistant(scope, { id, operation: randomUUID(), version: 0, prompt: "Review", attachments: [], consent: chatConsent() }, connected.signal, vi.fn()))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(connected.signal.aborted).toBe(false);
  expect(settle).toHaveBeenCalledWith("reservation", "cancelled", undefined);
});
