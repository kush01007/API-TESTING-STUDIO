/** Purpose: Validates monitored request templates and reconstructs pinned worker inputs. */

import "server-only";
import type { AssertionDefinition } from "@/engine/types/assertion.types";
import type { HttpRequest } from "@/engine/types/request.types";
import type { TestSchedule } from "@/generated/prisma/client";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { reusableAssertions } from "./automation-definitions";
import type { JobInput } from "./ci-jobs";
import { inMaintenance } from "./monitor-health";
import { scheduleTarget } from "./schedule-target";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

export type MonitorExpectations = { statuses: number[]; assertions: AssertionDefinition[] };
export type MonitorExecution = MonitorExpectations & { latencyMs: number | null; timeoutMs: number };
export const monitorReadOnly = (request: HttpRequest) => ["GET", "HEAD", "OPTIONS"].includes(request.method);
export function monitorLimits() {
  const configured = (value: string | undefined, initial: number, min: number, max: number) => {
    const number = Number(value);
    return value && Number.isInteger(number) && number >= min && number <= max ? number : initial;
  };
  return { minimum: configured(process.env.STUDIO_MONITOR_MIN_INTERVAL_MINUTES, 5, 5, 1440),
    workspace: configured(process.env.STUDIO_MONITOR_MAX_PER_WORKSPACE, 40, 1, 100) };
}

export function monitorExpectations(value: Record<string, unknown>, request: HttpRequest): MonitorExpectations {
  const statuses = value.statuses;
  if (!Array.isArray(statuses) || !statuses.length || statuses.length > 12 || statuses.some((status) => !Number.isInteger(status) || status < 200 || status > 599)) {
    throw new WorkspaceInputError("Enter one to twelve expected HTTP status codes from 200 to 599.");
  }
  return { statuses: [...new Set(statuses)] as number[], assertions: reusableAssertions(value.assertions ?? [], request, true) };
}

export function monitorEndpoint(request: HttpRequest) {
  return playgroundRedactor([request]).preview(request).url.split(/[?#]/, 1)[0].slice(0, 1024);
}

export async function monitorDefinition(tx: WorkspaceTransaction, schedule: TestSchedule) {
  const row = await tx.healthMonitor.findFirst({ where: { id: schedule.id, workspaceId: schedule.workspaceId, projectId: schedule.projectId, archivedAt: null } });
  if (!row) throw workspaceNotFound();
  return row;
}

export async function monitoredTarget(tx: WorkspaceTransaction, schedule: TestSchedule) {
  const row = await monitorDefinition(tx, schedule);
  if (inMaintenance(row, new Date())) throw jsonResponse({ message: "This monitor is in a maintenance window.", code: "maintenance" }, 409);
  const target = row.standalone ? null : await scheduleTarget(tx, schedule.workspaceId, schedule.projectId, "requests", schedule.targetId);
  const request = (target?.input.definition ?? row.standalone) as HttpRequest;
  const configuration = row.checks as unknown as MonitorExpectations;
  const revision = target?.revision ?? schedule.targetRevision;
  const input: JobInput = { kind: "requests", definitionId: schedule.targetId, name: schedule.name,
    requestId: target?.input.requestId, revision, definition: request, overrides: {},
    monitor: { ...configuration, latencyMs: row.latencyMs, timeoutMs: row.timeoutMs } };
  return { input, revision, readOnly: monitorReadOnly(request) };
}
