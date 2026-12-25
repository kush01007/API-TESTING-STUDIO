/** Purpose: Uses the existing JUnit formatter for retained CLI and CI results. */

import "server-only";
import { serializeJUnit } from "./report-formats";
import type { ReportRun, ReportResult } from "@/features/workspace/report-data";
import type { HistoryOutcome } from "@/features/workspace/history-data";
import type { Prisma } from "@/generated/prisma/client";

const outcomes: Record<string, HistoryOutcome> = { PASSED: "PASS", FAILED: "FAIL", ERROR: "ERROR", CANCELLED: "CANCELLED" };
type Item = { name?: string; status?: HistoryOutcome; durationMs?: number; message?: string;
  error?: { messages?: string[] }; assertionResults?: ReportResult["assertions"]; assertions?: ReportResult["assertions"] };

export function ciJUnit(job: { id: string; state: string; result: Prisma.JsonValue; createdAt: Date;
  startedAt: Date | null; finishedAt: Date | null; projectId: string }) {
  const result = (job.result ?? {}) as { results?: Item[]; steps?: Item[]; message?: string };
  const status = outcomes[job.state] ?? "ERROR";
  const durationMs = +((job.finishedAt ?? new Date())) - +(job.startedAt ?? job.createdAt);
  const cases = result.results ?? result.steps ?? [{ name: "Execution", status, durationMs, message: result.message }];
  const run: ReportRun = { name: `Execution ${job.id}`, project: job.projectId, environment: null, kind: result.steps ? "WORKFLOW" : "SUITE",
    status, startedAt: (job.startedAt ?? job.createdAt).toISOString(), finishedAt: job.finishedAt?.toISOString() ?? null, durationMs,
    responseMs: null, method: null, endpoint: null, httpStatus: null, definitionRevision: null, environmentRevision: null,
    definitionState: "available", caseCount: cases.length, assertionsPassed: null, assertionCount: null, capture: "retained",
    results: cases.map((item, position) => ({ position, name: item.name ?? `Case ${position + 1}`, method: null, endpoint: null,
      status: item.status ?? status, durationMs: item.durationMs ?? null, httpStatus: null, assertions: item.assertionResults ?? item.assertions ?? [],
      message: item.message ?? item.error?.messages?.join("\n") ?? null, capture: "retained" })) };
  return serializeJUnit({ schemaVersion: 1, generatedAt: new Date().toISOString(), type: "executions", scope: "current",
    cutoff: null, filters: null, runs: [run] });
}
