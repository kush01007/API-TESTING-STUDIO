/** Purpose: Scopes regression baselines to their saved request and persists server-computed comparisons. */

import "server-only";
import { detectRegression } from "@/engine/regression/regressionDetector";
import { validateRegressionSnapshot, type RegressionOptions } from "@/engine/regression/resultComparator";
import type { HttpResponse } from "@/engine/types/response.types";
import { idOf, nameOf, object, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { verifiedSnapshot } from "@/features/playground/regression-receipt";
import { requireRevision, storedJson } from "./automation.service";
import { type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

export function baselineScope(workspaceId: string, projectId: string, requestId?: string) {
  return { ...(requestId && { requestId }), request: { projectId, project: { workspaceId } } };
}

export function checkedRegressionOptions(value: unknown): RegressionOptions {
  const { ignoredPaths, compareValues, toleranceMs, tolerancePercent } = object(value);
  if (!Array.isArray(ignoredPaths) || ignoredPaths.length > 50 || ignoredPaths.some((path) => typeof path !== "string" || path.length > 256) ||
    typeof compareValues !== "boolean" || typeof toleranceMs !== "number" || typeof tolerancePercent !== "number" ||
    [toleranceMs, tolerancePercent].some((item) => !Number.isFinite(item) || item < 0)) throw new WorkspaceInputError("Provide valid comparison options.");
  return { ignoredPaths, compareValues, toleranceMs, tolerancePercent };
}

export async function writeBaseline(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, data: Record<string, unknown>) {
  const requestId = idOf(data.requestId);
  await tx.savedRequest.findUniqueOrThrow({ where: { id: requestId, projectId, project: { workspaceId: access.id } }, select: { id: true } });
  const id = optionalId(data.id);
  const baseline = id ? await tx.regressionBaseline.findUniqueOrThrow({ where: { id, ...baselineScope(access.id, projectId, requestId) } }) : null;
  const updatedAt = baseline ? requireRevision(data.revision, baseline.updatedAt) : undefined;
  const input = data.definition === undefined ? {} : object(data.definition);
  const options = checkedRegressionOptions(input.options ?? baseline?.options);
  const snapshot = (input.snapshot ?? baseline?.snapshot) as HttpResponse;
  if (!snapshot || snapshot.kind !== "response") throw new WorkspaceInputError("Capture a sandbox response before saving a baseline.");
  const fingerprint = input.snapshot === undefined && baseline ? baseline.fingerprint : verifiedSnapshot(access.userId, access.id, input.receipt, snapshot);
  if (!fingerprint) throw new WorkspaceInputError("Send the request again to capture fresh trusted evidence.");
  try { validateRegressionSnapshot(snapshot); detectRegression(snapshot, snapshot, options); }
  catch (error) { throw new WorkspaceInputError(error instanceof Error ? error.message : "Invalid baseline."); }
  const fields = { name: nameOf(data.name), fingerprint, snapshot: storedJson(snapshot), options: storedJson(options) };
  const item = baseline
    ? await tx.regressionBaseline.update({ where: { id: baseline.id }, data: { ...fields, updatedAt } })
    : await tx.regressionBaseline.create({ data: { ...fields, requestId } });
  return { id: item.id, name: item.name, revision: item.updatedAt.toISOString(), definition: { response: item.snapshot, options: item.options }, history: [] };
}
