/** Purpose: Loads project-owned execution targets and evaluates the reviewed revision and write risk. */

import "server-only";
import type { HttpRequest } from "@/engine/types/request.types";
import { buildRequestDraft, RequestDraftError } from "@/features/playground/request-draft";
import { editorValues, savedRequestContent, WorkspaceInputError } from "@/features/workspace/workspace-data";
import type { ScheduleKind } from "@/features/workspace/schedule-data";
import { getAutomation } from "./automation.service";
import type { JobInput } from "./ci-jobs";
import { getSavedRequest } from "./endpoint.service";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const safeMethod = (method: unknown) => method === "GET" || method === "HEAD" || method === "OPTIONS";
const readOnly = (requests: HttpRequest[]) => requests.length > 0 && requests.every(({ method }) => safeMethod(method));

export async function scheduleTarget(tx: WorkspaceTransaction, workspaceId: string, projectId: string, kind: ScheduleKind, id: string) {
  const input = (name: string, revision: string, definition: unknown, requestId?: string | null): JobInput =>
    ({ kind, definitionId: id, name, revision, definition, requestId, overrides: {} });
  if (kind === "requests") {
    const row = await getSavedRequest(tx, workspaceId, projectId, undefined, id);
    const draft = savedRequestContent(row);
    if (!draft) throw new WorkspaceInputError("Save a complete request to schedule it.");
    try {
      const request = buildRequestDraft(editorValues(draft));
      if (request.payload?.kind === "binary" || request.payload?.kind === "multipart") throw new WorkspaceInputError("Choose a request that can run without local files.");
      return { input: input(row.name, row.revision, request, id), revision: row.revision, readOnly: readOnly([request]) };
    } catch (error) {
      if (error instanceof RequestDraftError) throw new WorkspaceInputError("Save a complete runnable request to schedule it.");
      throw error;
    }
  }
  if (kind === "baselines") {
    const baseline = await tx.regressionBaseline.findFirst({ where: { id, request: { projectId } },
      select: { name: true, updatedAt: true, fingerprint: true, options: true, snapshot: true, requestId: true, request: true } });
    if (!baseline) throw workspaceNotFound();
    const revision = baseline.updatedAt.toISOString();
    return { input: input(baseline.name, revision, baseline, baseline.requestId), revision: `${revision}/${baseline.request.updatedAt.toISOString()}`,
      readOnly: safeMethod(baseline.request.method) };
  }
  const { name, revision, definition } = await getAutomation(tx, workspaceId, projectId, kind, id, false);
  if (definition.steps) return { input: input(name, revision, definition), revision, readOnly: readOnly(definition.steps.map(({ request }) => request)) };
  const requests = [...(definition.cases ?? []), ...(definition.generated ?? [])].map(({ request }) => request);
  // Generation can materialize additional cases at execution time. An unknown method requires Owner approval.
  const generation = definition.generation as { request?: HttpRequest } | undefined;
  const safe = generation ? safeMethod(generation.request?.method) && requests.every(({ method }) => safeMethod(method)) : readOnly(requests);
  return { input: input(name, revision, definition, definition.requestId), revision, readOnly: safe };
}

export async function scheduleEnvironment(tx: WorkspaceTransaction, projectId: string, id: string | null) {
  if (!id) return undefined;
  const row = await tx.environment.findFirst({ where: { id, projectId }, select: { id: true, name: true, updatedAt: true } });
  if (!row) throw workspaceNotFound();
  return { id, name: row.name, revision: row.updatedAt.toISOString() };
}
