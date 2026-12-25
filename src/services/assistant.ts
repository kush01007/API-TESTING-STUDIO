/** Purpose: Persists and coordinates scoped Assistant conversations and adopts explicitly reviewed native resources. */

import "server-only";
import { providerFor, platformCredential, AiProviderError, isFree } from "@/ai/client";
import { assistantInstruction, assistantSchema, assistantText, convertAssistantReply, publicAssistantPreview, validateAssistantProposal } from "@/ai/chatbot";
import { maxAssistantPrompt, type AssistantChat, type AssistantProposal, type AssistantTurn } from "@/ai/assistant-data";
import { boundedText } from "@/ai/context";
import type { HttpRequest } from "@/engine/types/request.types";
import type { TestCase } from "@/engine/types/test.types";
import type { AiConversation } from "@/generated/prisma/client";
import { idOf, nameOf, object, optionalId, savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { workspaceDb } from "@/lib/db";
import { aiKey, aiReservation, aiSettings, checkSharing, finishAiUsage, requireAi, reserveAiUsage } from "./ai-settings";
import { createAiReviewDraft } from "./ai-generation";
import { assistantCatalog, assistantSuiteCases, resolveAssistantContext } from "./assistant-context";
import { storedJson, writeAutomation } from "./automation.service";
import { createSavedRequest } from "./endpoint.service";
import { inWorkspace, workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const recent = () => new Date(Date.now() - 90 * 86_400_000);
const summaries = { id: true, title: true, version: true, updatedAt: true } as const;
const listLimit = 15;
type Scope = { workspaceId: string; projectId: string; actorId: string };
const changed = () => jsonResponse({ message: "This conversation changed. Reload it and try again." }, 409);
const busy = () => jsonResponse({ message: "This conversation already has a reply in progress." }, 409);
const dto = (row: AiConversation): AssistantChat => ({ id: row.id, title: row.title, version: row.version, updatedAt: row.updatedAt.toISOString(),
  turns: row.turns as unknown as AssistantTurn[] });
const byId = (scope: Scope, id: string) => ({ ...scope, id, updatedAt: { gte: recent() } });

async function checkProject(tx: WorkspaceTransaction, scope: Scope) {
  if (!await tx.project.findFirst({ where: { id: scope.projectId, workspaceId: scope.workspaceId }, select: { id: true } })) throw workspaceNotFound();
}

async function loadChat(tx: WorkspaceTransaction, scope: Scope, id: string) {
  const row = await tx.aiConversation.findFirst({ where: byId(scope, id) });
  if (!row) throw workspaceNotFound();
  return row;
}

function checkVersion(row: AiConversation, value: unknown) {
  if (value !== row.version) throw changed();
  if (row.pendingId && row.pendingUntil && row.pendingUntil > new Date()) throw busy();
}

export async function readAssistant(scope: Scope, params: URLSearchParams, signal: AbortSignal) {
  const result = await inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
    await checkProject(tx, scope);
    if (params.has("catalog")) return { catalog: await assistantCatalog(tx, scope.projectId) };
    if (params.has("cases")) return { cases: await assistantSuiteCases(tx, scope.workspaceId, scope.projectId, idOf(params.get("cases"))) };
    if (params.has("reference")) {
      const kind = params.get("reference");
      if (!kind || !["suite", "workflow", "baseline"].includes(kind)) throw workspaceNotFound();
      const { context } = await resolveAssistantContext(tx, scope.workspaceId, scope.projectId, [{ kind, id: params.get("id") }]);
      return { reference: context[0] };
    }
    if (params.has("id")) return { chat: dto(await loadChat(tx, scope, idOf(params.get("id")))) };
    let cursor;
    if (params.has("cursor")) {
      const [, millis, rawId] = /^(\d{13})\|([a-f\d-]{36})$/i.exec(params.get("cursor") ?? "") ?? [];
      if (!millis) throw new WorkspaceInputError("Use a valid conversation cursor.");
      const id = idOf(rawId), updatedAt = new Date(Number(millis));
      cursor = { OR: [{ updatedAt: { lt: updatedAt, gte: recent() } }, { updatedAt, id: { lt: id } }] };
    }
    const search = (params.get("q") ?? "").trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
    const chats = await tx.aiConversation.findMany({ where: { ...scope, updatedAt: { gte: recent() }, ...cursor,
      ...(search && { title: { contains: search, mode: "insensitive" as const } }) },
      select: summaries, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: listLimit + 1 });
    const last = chats[listLimit - 1];
    const row = await tx.workspaceAi.findUnique({ where: { workspaceId: scope.workspaceId } });
    return { chats: chats.slice(0, listLimit), next: chats.length > listLimit ? `${+last.updatedAt}|${last.id}` : null, settings: await aiSettings(tx, access, scope.projectId, row), row };
  }, false);
  if (!("settings" in result) || !result.settings) return result;
  const { row, ...page } = result;
  if (!params.has("models")) return page;
  const settings = page.settings;
  if (!settings.enabled || !settings.keyConfigured || !(settings.canManage || settings.allowEditors)) return { ...page, models: [] };
  if (settings.privacyBlock) return { ...page, models: [], modelError: settings.privacyBlock };
  const configured = modelChoices(settings.model, settings.provider);
  try {
    const models = (await providerFor(settings.provider).models(signal, aiKey(scope.workspaceId, row ?? null))).filter(({ id }) => configured.has(id)).map((row) => ({ id: row.id, free: isFree(row) }));
    return { ...page, models, ...(models.length ? {} : { modelError: "No configured model currently meets the text, structured-output and pricing policy. Check Manage → AI." }) };
  } catch (error) {
    if (error instanceof AiProviderError) return { ...page, models: [], modelError: error.message };
    throw error;
  }
}

function modelChoices(active: string, provider: string) {
  return new Set([active, provider === "openrouter" ? platformCredential("openrouter").model : ""].filter(Boolean));
}

function requestDraft(request: HttpRequest) {
  const payload = request.payload;
  if (payload && ["binary", "multipart"].includes(payload.kind)) throw new WorkspaceInputError("Attach local upload files in the request editor.");
  const advanced = payload?.kind === "form" ? { mode: "form", form: payload.fields, cookies: request.cookies }
    : payload?.kind === "text" || payload?.kind === "xml" || payload?.kind === "html"
      ? { mode: payload.kind, text: { [payload.kind]: payload.text }, cookies: request.cookies } : { cookies: request.cookies };
  return savedDraft({ url: request.url, method: request.method, timeoutMs: request.timeoutMs, config: {
    headers: Object.entries(request.headers ?? {}).map(([key, value]) => ({ key, value })), queries: [], body: request.body,
    auth: request.auth ?? { type: "none" }, advanced, maxRedirects: request.maxRedirects,
  } });
}

function targetProposal(turns: AssistantTurn[], data: Record<string, unknown>) {
  const index = turns.findIndex(({ id }) => id === data.turnId);
  const turn = turns[index];
  const proposalIndex = turn?.proposals.findIndex(({ id }) => id === data.proposalId) ?? -1;
  const proposal = turn?.proposals[proposalIndex];
  if (!proposal) throw workspaceNotFound();
  return { index, proposalIndex, proposal };
}

export async function mutateAssistant(scope: Scope, data: Record<string, unknown>) {
  return inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
    await checkProject(tx, scope);
    if (data.action === "create") {
      const previous = await tx.aiConversation.findMany({ where: scope, select: { id: true, updatedAt: true },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: 49, take: 50 });
      const expired = previous.map(({ id }) => id);
      await tx.aiConversation.deleteMany({ where: { ...scope, OR: [{ updatedAt: { lt: recent() } }, { id: { in: expired } }],
        AND: [{ OR: [{ pendingUntil: null }, { pendingUntil: { lt: new Date() } }] }] } });
      if (await tx.aiConversation.count({ where: scope }) >= 50) throw jsonResponse({ message: "Delete a conversation before starting another." }, 429);
      return { chat: dto(await tx.aiConversation.create({ data: { ...scope, title: "New chat", turns: [] } })) };
    }
    const id = idOf(data.id);
    const row = await loadChat(tx, scope, id);
    const where = { ...scope, id, version: row.version };
    if (data.action === "stop") {
      await tx.aiConversation.updateMany({ where: { ...where, pendingId: idOf(data.operation) }, data: { pendingId: null, pendingUntil: null } });
      return { stopped: true };
    }
    checkVersion(row, data.version);
    if (data.action === "delete") {
      await tx.aiConversation.deleteMany({ where });
      return { deleted: true };
    }
    if (data.action === "rename") {
      const title = nameOf(assistantText(boundedText(data.title, 400), 100));
      const updated = await tx.aiConversation.update({ where, data: { title, version: { increment: 1 } } });
      return { chat: dto(updated) };
    }
    if (!["dismiss", "restore", "apply", "review-tests"].includes(String(data.action))) throw new WorkspaceInputError("Choose a supported conversation action.");
    const turns = dto(row).turns;
    const { index, proposalIndex, proposal } = targetProposal(turns, data);
    if (proposal.state === "applied") return { chat: dto(row), result: proposal.result };
    if (data.action === "apply" || data.action === "review-tests") {
      const references = turns[index].attachments.filter(({ id }) => id);
      const { found } = await resolveAssistantContext(tx, scope.workspaceId, scope.projectId, references);
      if (found.some(({ revision }, index) => revision !== references[index].revision)) {
        throw jsonResponse({ message: "An attached resource changed. Regenerate the proposal with its current definition." }, 409);
      }
    }
    if (data.action === "review-tests") {
      if (!["assertions", "tests"].includes(proposal.kind) || proposal.state === "dismissed" || data.confirm !== true) {
        throw new WorkspaceInputError("Review and confirm a test or assertion proposal first.");
      }
      if (proposal.reviewDraftId) return { chat: dto(row), reviewDraftId: proposal.reviewDraftId };
      const content = object(validateAssistantProposal(proposal.kind, data.proposal ?? proposal.data, true));
      const cases = proposal.kind === "tests" ? content.cases as TestCase[] : [{
        name: nameOf(data.name ?? proposal.title), request: content.request, assertions: content.assertions,
      } as TestCase];
      const draft = await createAiReviewDraft(tx, scope, turns[index].model, "description", {
        refs: [], endpoints: [], gaps: [], warnings: ["Assistant suggestions require review of the target and expected behavior."],
        cases: cases.map((test, index) => ({ test: { ...test, id: `ai-${index + 1}`, origin: "ai" },
          category: "Assistant", description: proposal.summary, expected: "", assumption: "Review against the API contract.", review: true, duplicate: false })),
      });
      turns[index].proposals[proposalIndex] = { ...proposal, reviewDraftId: draft.id };
      const updated = await tx.aiConversation.update({ where, data: { version: { increment: 1 }, turns: storedJson(turns, 384_000) } });
      return { chat: dto(updated), reviewDraftId: draft.id };
    }
    let result: AssistantProposal["result"];
    if (data.action === "apply") {
      if (proposal.state === "dismissed") throw new WorkspaceInputError("Restore the proposal before applying it.");
      if (data.confirm !== true) throw new WorkspaceInputError("Review and confirm the proposal before applying it.");
      const payload = validateAssistantProposal(proposal.kind, data.proposal ?? proposal.data);
      const name = nameOf(data.name ?? proposal.title);
      if (proposal.kind === "request") {
        const request = await createSavedRequest(tx, access, scope.projectId, optionalId(data.folderId), name, requestDraft(payload as unknown as HttpRequest));
        result = { kind: "request", id: request.id, name };
      } else if (proposal.kind === "workflow") {
        const item = await writeAutomation(tx, access, scope.projectId, "workflows", { name, definition: payload });
        result = { kind: "workflow", id: item.id, name };
      } else {
        const native = object(payload);
        const cases = proposal.kind === "assertions" ? [{ name, request: native.request, assertions: native.assertions, origin: "ai" }] : native.cases;
        const item = await writeAutomation(tx, access, scope.projectId, "suites", { name, definition: { cases } });
        result = { kind: "suite", id: item.id, name };
      }
    }
    const state = result ? "applied" : data.action === "dismiss" ? "dismissed" : undefined;
    turns[index].proposals[proposalIndex] = { ...proposal, state, result };
    const updated = await tx.aiConversation.update({ where, data: { version: { increment: 1 }, turns: storedJson(turns, 384_000) } });
    return { chat: dto(updated), result };
  });
}

export function retainAssistantTurns(turns: AssistantTurn[]) {
  const kept = turns.slice(-20);
  while (kept.length > 1 && Buffer.byteLength(JSON.stringify(kept)) > 340_000) kept.shift();
  return kept;
}

export async function sendAssistant(scope: Scope, data: Record<string, unknown>, requestSignal: AbortSignal, progress: (characters: number) => void,
  preview?: (text: string) => void) {
  const id = idOf(data.id), operation = idOf(data.operation);
  const where = { ...scope, id };
  const loaded = await inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
    await checkProject(tx, scope);
    const row = await loadChat(tx, scope, id);
    const turns = dto(row).turns;
    if (turns.some((turn) => turn.id === operation)) return { cached: dto(row) } as const;
    checkVersion(row, data.version);
    const index = data.fromTurn ? turns.findIndex(({ id }) => id === data.fromTurn) : turns.length;
    if (index < 0) throw workspaceNotFound();
    const prompt = assistantText(boundedText(data.prompt, maxAssistantPrompt), maxAssistantPrompt);
    if (!prompt) throw new WorkspaceInputError("Enter a message to continue.");
    const settingsRow = await tx.workspaceAi.findUnique({ where: { workspaceId: scope.workspaceId } });
    const settings = requireAi(access, settingsRow);
    const modelId = typeof data.model === "string" && data.model ? data.model : settings.model;
    if (!modelId || !modelChoices(settings.model, settings.provider).has(modelId)) throw new WorkspaceInputError("Choose a configured Assistant model.");
    checkSharing(access, settingsRow, scope.projectId, data.consent, Array.isArray(data.attachments) && data.attachments.length ? "chat:context" : "chat");
    const { found, context } = await resolveAssistantContext(tx, scope.workspaceId, scope.projectId, data.attachments);
    const claimed = await tx.aiConversation.updateMany({ where: { ...where, version: row.version,
      OR: [{ pendingUntil: null }, { pendingUntil: { lte: new Date() } }] },
    data: { pendingId: operation, pendingUntil: new Date(Date.now() + 65_000), updatedAt: row.updatedAt } });
    if (!claimed.count) throw changed();
    return { row, turns: turns.slice(0, index), settingsRow, settings, access, modelId, prompt, context, found } as const;
  });
  if ("cached" in loaded) return loaded.cached;
  const db = workspaceDb();
  const pending = { ...where, version: loaded.row.version, pendingId: operation };
  const stopped = new AbortController();
  const signal = AbortSignal.any([requestSignal, stopped.signal]);
  let watch: ReturnType<typeof setTimeout> | undefined;
  let watching = false;
  async function checkStop() {
    if (!watching || signal.aborted) return;
    try {
      const claim = await db.aiConversation.findFirst({ where: pending, select: { id: true } });
      if (watching && !claim) stopped.abort();
    } catch { /* The final revision check still guards the write after a transient read failure. */ }
    if (watching && !signal.aborted) watch = setTimeout(() => { void checkStop(); }, 850);
  }
  let reservation: { id: string } | undefined;
  let usage;
  let success = false;
  let dispatched = false;
  try {
    signal.throwIfAborted();
    const aiProvider = providerFor(loaded.settings.provider);
    const key = aiKey(scope.workspaceId, loaded.settingsRow);
    const model = (await aiProvider.models(signal, key)).find((item) => item.id === loaded.modelId);
    if (!model) throw jsonResponse({ message: "This configured model is unavailable for structured responses. Check Manage → AI." }, 409);
    const history = loaded.turns.slice(-6).map(({ user, answer }) => ({ user: user.slice(0, 1600), assistant: answer.slice(0, 2200) }));
    const context = { history, attachmentEvidence: loaded.context, question: loaded.prompt };
    const bytes = Buffer.byteLength(assistantInstruction + JSON.stringify(assistantSchema) + JSON.stringify(context)) + 1024;
    const maxTokens = 3500;
    if (bytes > 56_000 || bytes + maxTokens > model.context) throw new WorkspaceInputError("This conversation and its attachments exceed the model's context limit.");
    reservation = await reserveAiUsage(loaded.access, model.id, loaded.settings.keyMode, aiReservation(model, bytes, maxTokens));
    await inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
      const settings = await tx.workspaceAi.findUnique({ where: { workspaceId: scope.workspaceId } });
      requireAi(access, settings);
      if (Number(settings?.updatedAt ?? 0) !== Number(loaded.settingsRow?.updatedAt ?? 0)) throw changed();
      if (!await tx.aiConversation.findFirst({ where: pending, select: { id: true } })) throw changed();
    }, false);
    signal.throwIfAborted();
    // A Stop request can reach a different instance, and a proxy can keep an abandoned stream open.
    watching = true;
    watch = setTimeout(() => { void checkStop(); }, 850);
    let lastPreview = "";
    const reply = await aiProvider.complete({ key, model, instruction: assistantInstruction, context, schema: assistantSchema,
      maxTokens, zeroRetention: loaded.settings.zeroRetention, signal, onDispatch: () => { dispatched = true; }, onProgress: progress, onPartial: preview && ((content) => {
        const safe = publicAssistantPreview(content);
        if (safe && safe !== lastPreview) { lastPreview = safe; preview(safe); }
      }) });
    usage = reply.usage;
    signal.throwIfAborted();
    const turn: AssistantTurn = { id: operation, user: loaded.prompt, ...convertAssistantReply(reply.content), model: model.id,
      createdAt: new Date().toISOString(), attachments: loaded.found };
    const result = await inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
      const settings = await tx.workspaceAi.findUnique({ where: { workspaceId: scope.workspaceId } });
      requireAi(access, settings);
      signal.throwIfAborted();
      const updated = await tx.aiConversation.updateMany({ where: { ...pending, pendingUntil: { gt: new Date() } }, data: {
        turns: storedJson(retainAssistantTurns([...loaded.turns, turn]), 384_000), version: { increment: 1 }, pendingId: null, pendingUntil: null,
        ...(loaded.row.title === "New chat" && { title: loaded.prompt.replace(/\s+/g, " ").slice(0, 75) }),
      } });
      if (!updated.count) throw changed();
      return dto(await loadChat(tx, scope, id));
    });
    success = true;
    return result;
  } catch (error) {
    if (error instanceof AiProviderError) usage ??= error.usage;
    throw error;
  } finally {
    watching = false;
    clearTimeout(watch);
    if (!success) await db.aiConversation.updateMany({ where: pending, data: { pendingId: null, pendingUntil: null,
      updatedAt: loaded.row.updatedAt } }).catch(() => {});
    if (reservation) await finishAiUsage(reservation.id, !dispatched ? "released" : success ? "completed" : signal.aborted ? "cancelled" : "failed", usage);
  }
}

