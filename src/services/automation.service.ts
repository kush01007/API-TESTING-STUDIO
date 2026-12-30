/** Purpose: Persists scoped test suites and workflows, preserving run evidence independently of edits. */

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { TestCase } from "@/engine/types/test.types";
import type { WorkflowConfig } from "@/engine/types/workflow.types";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";
import { nameOf, object, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { environmentBindings } from "./environment.service";
import { manualCases, reusableAssertions, reusableAuth, reusableRequest, reusableWorkflow } from "./automation-definitions";
import { projectScope } from "./project.service";
import { type WorkspaceAccess, type WorkspaceTransaction, workspaceNotFound } from "./workspace-access";

export type AutomationKind = "suites" | "workflows";
const summary = { id: true, name: true, updatedAt: true } as const;
const cases = { orderBy: { position: "asc" as const }, select: { definition: true } };
const histories = { orderBy: { startedAt: "desc" as const }, take: 20,
  select: { id: true, startedAt: true, status: true, definitionRevision: true, evidence: true } };

export function storedJson(value: unknown, limit = 1024 * 1024) {
  const text = JSON.stringify(value);
  if (!text || Buffer.byteLength(text) > limit) throw new WorkspaceInputError("The configuration or captured evidence is too large to save.");
  return JSON.parse(text) as Prisma.InputJsonValue;
}

function whereProject(workspaceId: string, projectId: string) {
  return { projectId, project: projectScope(workspaceId, projectId) };
}

export function requireRevision(revision: unknown, updatedAt: Date) {
  if (revision !== updatedAt.toISOString()) throw jsonResponse({ message: "This item changed elsewhere. Reopen it before changing it." }, 409);
  return new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
}

async function requireProject(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {
  if (!await tx.project.findUnique({ where: projectScope(workspaceId, projectId), select: { id: true } })) throw workspaceNotFound();
}

export async function listAutomations(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, kind: AutomationKind) {
  await requireProject(tx, access.id, projectId);
  const where = whereProject(access.id, projectId);
  const select = summary;
  const orderBy = [{ name: "asc" as const }, { id: "asc" as const }];
  const rows = kind === "suites" ? await tx.testSuite.findMany({ where, select, orderBy }) : await tx.workflow.findMany({ where, select, orderBy });
  return { items: rows.map(({ updatedAt, ...row }) => ({ ...row, revision: updatedAt.toISOString() })) };
}

export async function getAutomation(tx: WorkspaceTransaction, workspaceId: string, projectId: string, kind: AutomationKind, id: string, includeHistory = true) {
  const where = { id, ...whereProject(workspaceId, projectId) };
  if (kind === "suites") {
    const row = await tx.testSuite.findUniqueOrThrow({ where, select: { ...summary, requestId: true, generation: true, cases: true,
      ...(includeHistory && { runs: histories }) } });
    const definitions = [...row.cases].sort((a, b) => a.position - b.position).map(({ definition }) => definition as unknown as TestCase);
    return { id, name: row.name, revision: row.updatedAt.toISOString(), definition: {
      requestId: row.requestId, generation: row.generation, cases: definitions.filter((test) => test.id.startsWith("manual-")),
      generated: definitions.filter((test) => !test.id.startsWith("manual-")),
    }, history: row.runs ?? [] };
  }
  const row = await tx.workflow.findUniqueOrThrow({ where, select: { ...summary, timeoutMs: true, steps: cases, ...(includeHistory && { runs: histories }) } });
  return { id, name: row.name, revision: row.updatedAt.toISOString(), definition: {
    timeoutMs: row.timeoutMs, steps: row.steps.map(({ definition }) => definition as unknown as WorkflowConfig["steps"][number]),
  }, history: row.runs ?? [] };
}

export async function automationRunDefinition(tx: WorkspaceTransaction, workspaceId: string, projectId: string, kind: AutomationKind, id: string, revision: unknown) {
  const saved = await getAutomation(tx, workspaceId, projectId, kind, id, false);
  if (saved.revision !== revision) throw jsonResponse({ message: "Reopen the saved definition before running it." }, 409);
  return saved;
}

async function suiteDefinition(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, input: unknown) {
  const data = object(input);
  const requestId = optionalId(data.requestId);
  if (requestId && !await tx.savedRequest.findUnique({ where: { id: requestId, ...whereProject(access.id, projectId) }, select: { id: true } })) {
    throw workspaceNotFound();
  }
  const manual = manualCases(data.cases ?? []);
  if (data.generation == null) {
    if (!manual.length) throw new WorkspaceInputError("Generate tests or add at least one manual case.");
    return { requestId, generation: undefined, definitions: manual };
  }
  const raw = object(data.generation);
  const request = reusableRequest(raw.request);
  if (!Array.isArray(raw.fields) || raw.fields.length > 24) throw new WorkspaceInputError("Configure up to 24 field rules.");
  const fields = raw.fields.map((value) => {
    const { field, invalidStatus, required, nonEmpty, expectedType, email, min, max } = object(value);
    return { field, invalidStatus, required, nonEmpty, expectedType, email, min, max };
  });
  const authRules = raw.authRules === undefined ? undefined : object(raw.authRules);
  const authVariants = authRules && {
    missingStatus: authRules.missingStatus,
    ...Object.fromEntries(["invalid", "expired", "insufficient"].flatMap((key) => {
      if (authRules[key] === undefined) return [];
      const entry = object(authRules[key]);
      return [[key, { expectedStatus: entry.expectedStatus, credentials: reusableAuth(entry.credentials) }]];
    })),
  };
  const generation = { request, fields, successStatus: raw.successStatus, authRules: authVariants,
    sampleAssertions: reusableAssertions(raw.sampleAssertions ?? [], request, true) };
  const active = optionalId(data.environmentId);
  const environment = active && await environmentBindings(tx, access.id, { projectId, environmentId: active }, "preview", access.userId);
  // Saving validates a local template without granting permission to dispatch it.
  const local = data.local === true;
  const bindings = local ? { values: new Map(), ...(environment && environment.bindings), local: true } :
    environment ? environment.bindings : undefined;
  const generated = preparePlaygroundTests(generation, bindings, local);
  if (!generated.ok) throw new WorkspaceInputError(generated.message);
  if (generated.value.length + manual.length > 25) throw new WorkspaceInputError("Keep the generated and manual cases to 25 in total.");
  const redact = playgroundRedactor(generated.value.map((test) => test.request));
  const definitions = generated.value.map((test) => ({ id: test.id, name: redact.text(test.name), request: redact.preview(test.request),
    assertions: test.assertions.map((rule) => rule.type === "status" ? rule : { type: rule.type }) }));
  return { requestId, generation: storedJson(generation, 32 * 1024), definitions: [...definitions, ...manual] };
}

export async function writeAutomation(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, kind: AutomationKind, data: Record<string, unknown>) {
  await requireProject(tx, access.id, projectId);
  const id = optionalId(data.id);
  const sourceId = optionalId(data.sourceId);
  const name = nameOf(data.name);
  const scope = whereProject(access.id, projectId);
  if (id && sourceId) throw new WorkspaceInputError("Choose either an existing item or a copy source.");
  if (kind === "suites") {
    const source = (id || sourceId) ? await tx.testSuite.findUniqueOrThrow({ where: { id: (id ?? sourceId)!, ...scope }, include: { cases: { orderBy: { position: "asc" } } } }) : undefined;
    const updatedAt = id && source ? requireRevision(data.revision, source.updatedAt) : undefined;
    if (id && source && data.definition === undefined) {
      await tx.testSuite.update({ where: { id, ...scope }, data: { name, updatedAt } });
      return getAutomation(tx, access.id, projectId, kind, id);
    }
    const replacement = sourceId && source ? {
      requestId: source.requestId, generation: source.generation as Prisma.InputJsonValue | undefined,
      definitions: source.cases.map(({ definition }) => definition as unknown as TestCase),
    } : await suiteDefinition(tx, access, projectId, data.definition);
    const definitions = replacement.definitions.map((entry, position) => ({
      position, name: nameOf(entry.name), definition: storedJson(entry, 64 * 1024),
    }));
    const config = { name, requestId: replacement.requestId, generation: replacement.generation ?? Prisma.DbNull };
    const row = id
      ? await tx.testSuite.update({ where: { id, ...scope }, data: { ...config, updatedAt, cases: { deleteMany: {}, create: definitions } } })
      : await tx.testSuite.create({ data: { ...config, projectId, cases: { create: definitions } } });
    return getAutomation(tx, access.id, projectId, kind, row.id);
  }
  const source = (id || sourceId) ? await tx.workflow.findUniqueOrThrow({ where: { id: (id ?? sourceId)!, ...scope },
    include: { steps: { orderBy: { position: "asc" } } } }) : undefined;
  const updatedAt = id && source ? requireRevision(data.revision, source.updatedAt) : undefined;
  if (id && source && data.definition === undefined) {
    await tx.workflow.update({ where: { id, ...scope }, data: { name, updatedAt } });
    return getAutomation(tx, access.id, projectId, kind, id);
  }
  const definition = sourceId && source
    ? { timeoutMs: source.timeoutMs, steps: source.steps.map(({ definition }) => definition as unknown as WorkflowConfig["steps"][number]) }
    : reusableWorkflow(data.definition);
  const steps = definition.steps.map((step, position) => ({ position, name: step.name, definition: storedJson(step, 64 * 1024) }));
  const config = { name, timeoutMs: definition.timeoutMs };
  const row = id
    ? await tx.workflow.update({ where: { id, ...scope }, data: { ...config, updatedAt, steps: { deleteMany: {}, create: steps } } })
    : await tx.workflow.create({ data: { ...config, projectId, steps: { create: steps } } });
  return getAutomation(tx, access.id, projectId, kind, row.id);
}

export async function deleteAutomation(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, kind: AutomationKind, id: string, revision: unknown) {
  const where = { id, ...whereProject(access.id, projectId) };
  if (kind === "suites") {
    requireRevision(revision, (await tx.testSuite.findUniqueOrThrow({ where, select: summary })).updatedAt);
    await tx.testSuite.delete({ where });
  } else {
    requireRevision(revision, (await tx.workflow.findUniqueOrThrow({ where, select: summary })).updatedAt);
    await tx.workflow.delete({ where });
  }
  return { id };
}
