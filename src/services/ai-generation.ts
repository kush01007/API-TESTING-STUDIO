/** Purpose: Creates recoverable AI drafts and imports approved proposals using existing persistence services. */

import "server-only";
import { randomUUID } from "node:crypto";
import { providerFor, AiProviderError } from "@/ai/client";
import { baseUrlOf, boundedText, cleanPath, curlEvidence, languageOf, openApiEvidence, redactText, schemaSource, shape, sourceEvidence, targetEvidence } from "@/ai/context";
import { aiCategories, aiLanguages, aiSources, maxAiCases, type AiDraftResult, type AiSource } from "@/ai/test-draft";
import { caseFingerprint, convertProposal, proposalInstruction, proposalSchema } from "@/ai/testSuggestions";
import { buildRequestDraft } from "@/features/playground/request-draft";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import { editorValues, idOf, nameOf, object, optionalId, savedDraft, savedRequestContent, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { aiKey, aiReservation, sharingPolicy, checkSharing, finishAiUsage, requireAi, reserveAiUsage } from "./ai-settings";
import { manualCases, reusableAssertions, reusableRequest } from "./automation-definitions";
import { getAutomation, requireRevision, storedJson, writeAutomation } from "./automation.service";
import { createSavedRequest, getSavedRequest } from "./endpoint.service";
import { inWorkspace, workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const draftSelect = { id: true, model: true, source: true, createdAt: true, updatedAt: true, draft: true } as const;
const outputTokens = 3500;
type Payload = Pick<AiDraftResult, "refs" | "cases" | "endpoints" | "gaps" | "warnings">;

export async function createAiReviewDraft(tx: WorkspaceTransaction, scope: { workspaceId: string; projectId: string; actorId: string },
  model: string, source: AiSource, draft: Payload) {
  const row = await tx.aiDraft.create({ data: { id: randomUUID(), ...scope, model, source,
    draft: storedJson(draft, 384 * 1024) }, select: draftSelect });
  const expired = await tx.aiDraft.findMany({ where: scope, select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: 30, take: 30 });
  if (expired.length) await tx.aiDraft.deleteMany({ where: { ...scope, id: { in: expired.map(({ id }) => id) } } });
  return draftDto(row);
}

function draftDto(row: { id: string; model: string; source: string; createdAt: Date; updatedAt: Date; draft: unknown }): AiDraftResult {
  return { ...row.draft as Payload, id: row.id, model: row.model, source: row.source as AiSource,
    createdAt: row.createdAt.toISOString(), revision: row.updatedAt.toISOString() };
}

async function projectScope(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {
  if (!await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
}

export async function aiDrafts(workspaceId: string, projectId: string, userId: string) {
  return inWorkspace(workspaceId, userId, "edit", async (tx, access) => {
    await projectScope(tx, workspaceId, projectId);
    const [drafts, requests, suites, folders] = await Promise.all([
      tx.aiDraft.findMany({ where: { workspaceId, projectId, actorId: userId }, select: draftSelect, orderBy: { createdAt: "desc" }, take: 12 }),
      tx.savedRequest.findMany({ where: { projectId, method: { not: null } }, select: { id: true, name: true, updatedAt: true }, orderBy: { name: "asc" }, take: 200 }),
      tx.testSuite.findMany({ where: { projectId }, select: { id: true, name: true, updatedAt: true }, orderBy: { name: "asc" }, take: 100 }),
      tx.collection.findMany({ where: { projectId }, select: { id: true, name: true }, take: 200 }),
    ]);
    const settings = sharingPolicy(access, await tx.workspaceAi.findUnique({ where: { workspaceId } }), projectId);
    return { drafts: drafts.map(draftDto), requests, suites, folders, settings };
  }, false);
}

export async function generateAi(workspaceId: string, projectId: string, userId: string, data: Record<string, unknown>, signal: AbortSignal) {
  const source = aiSources.find((entry) => entry === data.source);
  const categories = Array.isArray(data.categories) ? aiCategories.filter((category) => (data.categories as unknown[]).includes(category)) : [];
  const limit = data.limit;
  if (!source || !categories.length || typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > maxAiCases) {
    throw new WorkspaceInputError("Select a supported source, categories and case limit.");
  }
  const loaded = await inWorkspace(workspaceId, userId, "edit", async (tx, access) => {
    await projectScope(tx, workspaceId, projectId);
    const row = await tx.workspaceAi.findUnique({ where: { workspaceId } });
    requireAi(access, row);
    checkSharing(access, row, projectId, data.consent, "tests:" + source);
    const ids = source === "saved" && Array.isArray(data.requestIds) ? [...new Set(data.requestIds.map(idOf))]
      : data.requestId && ["request", "response"].includes(source) ? [idOf(data.requestId)] : [];
    if (ids.length > 10 || source === "saved" && !ids.length) throw new WorkspaceInputError("Select one to ten saved requests.");
    const requests = await Promise.all(ids.map((id) => getSavedRequest(tx, workspaceId, projectId, undefined, id)));
    return { row, access, requests };
  }, false);
  const settings = requireAi(loaded.access, loaded.row);
  const aiProvider = providerFor(settings.provider);
  const key = aiKey(workspaceId, loaded.row);
  const refs = loaded.requests.map(({ id, revision }) => ({ id, revision }));
  const targets: ReturnType<typeof targetEvidence>[] = [];
  let sourceContext: unknown;
  let base: string | undefined;
  const warnings: string[] = [];
  if (source === "saved") {
    for (const saved of loaded.requests) {
      const draft = savedRequestContent(saved);
      if (!draft) throw new WorkspaceInputError("Select runnable saved requests.");
      targets.push(targetEvidence(buildRequestDraft(editorValues(draft))));
    }
  } else if (source === "request" || source === "response" || source === "schema" && data.request) {
    targets.push(targetEvidence(data.request));
    if (source === "response") {
      const response = object(data.response);
      if (typeof response.status !== "number" || response.status < 100 || response.status > 599) throw new WorkspaceInputError("Capture a response for the current request first.");
      sourceContext = { observedStatus: response.status, responseShape: shape(response.body), description: "One observation is not a guarantee for future inputs." };
    }
    if (source === "schema") sourceContext = { schema: schemaSource(boundedText(data.text)), note: "Schema scope requires user review." };
  } else if (source === "curl") {
    const curl = curlEvidence(boundedText(data.text));
    targets.push(curl);
    warnings.push(...curl.warnings);
  } else {
    base = baseUrlOf(data.base);
    const text = boundedText(data.text);
    if (source === "openapi") targets.push(...openApiEvidence(text, base));
    else if (source === "source") {
      const language = aiLanguages.find((item) => item === data.language && item !== "Auto") ??
        languageOf(text, typeof data.filename === "string" ? data.filename.slice(-100) : "");
      sourceContext = { language, excerpt: sourceEvidence(text) };
    } else if (source === "schema") sourceContext = { schema: schemaSource(text) };
    else sourceContext = { description: redactText(text).slice(0, 12_000) };
  }
  const instructions = typeof data.instructions === "string" && data.instructions.trim() ? redactText(boundedText(data.instructions, 1800)) : "";
  const context = { source, targets: targets.map(({ evidence }) => evidence), sourceContext, categories, caseLimit: limit, preferences: instructions };
  const model = (await aiProvider.models(signal, key)).find(({ id }) => id === settings.model);
  if (!model) throw jsonResponse({ message: "Select a supported model in Manage → AI." }, 409);
  // Using bytes plus message overhead provides a conservative input reservation for text tokenizers.
  const bytes = Buffer.byteLength(JSON.stringify(context) + proposalInstruction + JSON.stringify(proposalSchema)) + 1024;
  if (bytes > 44_000 || bytes + outputTokens > model.context) throw new WorkspaceInputError("This context is too large for the model. Narrow the source or select a larger model.");
  const estimated = aiReservation(model, bytes, outputTokens);
  const lease = await reserveAiUsage(loaded.access, model.id, settings.keyMode, estimated);
  let usage;
  let dispatched = false;
  try {
    signal.throwIfAborted();
    // An owner may have disabled AI or changed the selected key while the catalog was being loaded.
    await inWorkspace(workspaceId, userId, "edit", async (tx, access) => {
      const current = await tx.workspaceAi.findUnique({ where: { workspaceId } });
      requireAi(access, current);
      if (+new Date(current?.updatedAt ?? 0) !== +new Date(loaded.row?.updatedAt ?? 0)) {
        throw jsonResponse({ message: "AI settings changed. Review the current settings before retrying." }, 409);
      }
    }, false);
    const reply = await aiProvider.complete({ key, model, context, instruction: proposalInstruction, schema: proposalSchema,
      maxTokens: outputTokens, zeroRetention: settings.zeroRetention, signal, onDispatch: () => { dispatched = true; } });
    usage = reply.usage;
    signal.throwIfAborted();
    const observed = source === "response" ? object(sourceContext).observedStatus : undefined;
    const converted = convertProposal(reply.content, targets, base, limit, categories, typeof observed === "number" ? observed : undefined);
    const result = await inWorkspace(workspaceId, userId, "edit", async (tx, access) => {
      await projectScope(tx, workspaceId, projectId);
      requireAi(access, await tx.workspaceAi.findUnique({ where: { workspaceId } }));
      return createAiReviewDraft(tx, { workspaceId, projectId, actorId: userId }, model.id, source,
        { ...converted, refs, warnings: [...warnings, ...converted.warnings] });
    });
    await finishAiUsage(lease.id, "completed", usage);
    return result;
  } catch (error) {
    await finishAiUsage(lease.id, !dispatched ? "released" : signal.aborted ? "cancelled" : "failed", usage ?? (error instanceof AiProviderError ? error.usage : undefined));
    if (signal.aborted) throw new AiProviderError("Generation cancelled.", 499);
    throw error;
  }
}

export async function acceptAi(workspaceId: string, projectId: string, userId: string, data: Record<string, unknown>) {
  return inWorkspace(workspaceId, userId, "edit", async (tx, access) => {
    await projectScope(tx, workspaceId, projectId);
    const row = await tx.aiDraft.findFirst({ where: { id: idOf(data.draftId), workspaceId, projectId, actorId: userId }, select: draftSelect });
    if (!row) throw workspaceNotFound();
    const revision = requireRevision(data.revision, row.updatedAt);
    const previous = draftDto(row);
    if (data.action === "draft") {
      if (!Array.isArray(data.cases) || data.cases.length > maxAiCases) throw new WorkspaceInputError("Select up to twenty edited cases.");
      const cases = data.cases.map((value, index) => {
        const edited = object(value);
        const old = previous.cases.find(({ test }) => test.id === edited.id);
        const request = reusableRequest(edited.request);
        const checked = { id: `ai-${index + 1}`, name: nameOf(edited.name), request, assertions: reusableAssertions(edited.assertions, request, true) };
        return { category: "Manual review", description: "", expected: "", assumption: "", ...old, duplicate: false, review: true, test: checked };
      });
      const endpoints = Array.isArray(data.endpoints) && data.endpoints.length === previous.endpoints.length
        ? data.endpoints.map((value, index) => {
          const entry = object(value);
          const path = cleanPath(entry.path), method = HTTP_METHODS.find((method) => method === entry.method);
          if (!path || !method) throw new WorkspaceInputError("Use a supported method and relative endpoint path.");
          return { ...previous.endpoints[index], method, path, name: nameOf(entry.name) };
        }) : previous.endpoints;
      const { id, model, source, createdAt, revision: oldRevision, ...payload } = previous;
      void model; void source; void createdAt; void oldRevision;
      return draftDto(await tx.aiDraft.update({ where: { id }, data: { updatedAt: revision, draft: storedJson({ ...payload, cases, endpoints }) }, select: draftSelect }));
    }
    const actual = await tx.savedRequest.findMany({ where: { projectId, id: { in: previous.refs.map(({ id }) => id) } },
      select: { id: true, updatedAt: true } });
    if (data.confirmStale !== true && previous.refs.some((ref) => !actual.some(({ id, updatedAt }) => id === ref.id && updatedAt.toISOString() === ref.revision))) {
      throw jsonResponse({ message: "A source request changed or was removed. Review the draft and confirm you want to use the older evidence." }, 409);
    }
    if (data.action === "requests") {
      if (!Array.isArray(data.endpoints) || !data.endpoints.length || data.endpoints.length > 15) throw new WorkspaceInputError("Select one to fifteen endpoints.");
      const base = baseUrlOf(data.base);
      const folderId = optionalId(data.folderId);
      const items = [];
      for (const raw of data.endpoints) {
        const entry = object(raw);
        const path = cleanPath(entry.path), method = HTTP_METHODS.find((value) => value === entry.method);
        if (!path || !method) throw new WorkspaceInputError("Choose supported endpoint methods and relative paths.");
        const draft = savedDraft({ url: base + path, method, timeoutMs: 10_000, config: { auth: { type: "none" }, headers: [], queries: [] } });
        items.push(await createSavedRequest(tx, access, projectId, folderId, nameOf(entry.name), draft));
      }
      return { created: items.length };
    }
    if (data.action !== "suite" || !["new", "append", "replace"].includes(String(data.mode))) throw new WorkspaceInputError("Choose how to save these tests.");
    const incoming = manualCases(data.cases).map((test) => ({ ...test, origin: "ai" as const }));
    if (!incoming.length) throw new WorkspaceInputError("Select at least one approved case.");
    if (data.confirmWrites !== true && incoming.some(({ request }) => !["GET", "HEAD", "OPTIONS"].includes(request.method))) {
      throw new WorkspaceInputError("Confirm that you reviewed the cases that may change target data.");
    }
    const suiteId = data.mode === "new" ? undefined : idOf(data.suiteId);
    const suite = suiteId ? await getAutomation(tx, workspaceId, projectId, "suites", suiteId, false) : undefined;
    if (suite && suite.revision !== data.suiteRevision) throw jsonResponse({ message: "The destination suite changed. Refresh it before saving." }, 409);
    if (data.mode === "replace" && data.confirmReplace !== true) throw new WorkspaceInputError("Confirm replacement of both generated and manual cases.");
    const existing = suite && "cases" in suite.definition ? suite.definition : undefined;
    const append = data.mode === "append";
    const keys = new Set(append ? [...(existing?.cases ?? []), ...(existing?.generated ?? [])].map(caseFingerprint) : []);
    const unique = incoming.filter((test) => {
      const fingerprint = caseFingerprint(test);
      if (keys.has(fingerprint)) return false;
      keys.add(fingerprint);
      return true;
    });
    if (!unique.length) throw new WorkspaceInputError("All selected cases duplicate cases already present.");
    const item = await writeAutomation(tx, access, projectId, "suites", {
      id: suiteId, revision: suite?.revision, name: suite?.name ?? nameOf(data.name),
      definition: { requestId: existing?.requestId ?? (actual.length === 1 && previous.refs.length === 1 ? actual[0].id : null),
        generation: append ? existing?.generation : null, cases: [...(append ? existing?.cases ?? [] : []), ...unique] },
    });
    return { suite: item, duplicates: incoming.length - unique.length };
  });
}
