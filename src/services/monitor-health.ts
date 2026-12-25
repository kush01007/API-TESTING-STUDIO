/** Purpose: Classifies monitored HTTP evidence and evaluates consecutive outage and recovery thresholds. */

import type { RequestExecutionResult } from "@/engine/types/response.types";
import type { HealthObservation, HealthOutcome, HealthState } from "@/features/workspace/monitor-data";

export const observed = (outcome: HealthOutcome) => outcome === "PASS" || outcome === "SLOW" || outcome === "FAIL";
export const availability = (successes: number, failures: number) => successes + failures ? 100 * successes / (successes + failures) : null;

export function classifyCheck(result: RequestExecutionResult, options: {
  admitted: boolean; statuses: number[]; assertionsPassed: boolean; latencyMs?: number | null; certificateExpiresAt?: Date;
}): HealthObservation {
  const { admitted, statuses, assertionsPassed, latencyMs, certificateExpiresAt } = options;
  if (result.kind === "cancelled") return { outcome: "CANCELLED", message: "Check cancelled before recording an availability result." };
  if (result.kind === "response") {
    const evidence = { responseMs: result.durationMs, httpStatus: result.statusCode, certificateExpiresAt };
    if (!statuses.includes(result.statusCode)) return { ...evidence, outcome: "FAIL", message: `Unexpected HTTP ${result.statusCode}.` };
    if (!assertionsPassed) return { ...evidence, outcome: "FAIL", message: "One or more response assertions failed." };
    if (latencyMs && result.durationMs > latencyMs) return { ...evidence, outcome: "SLOW", message: `Response exceeded the ${latencyMs} ms threshold.` };
    if (certificateExpiresAt && +certificateExpiresAt - Date.now() < 14 * 86_400_000) {
      return { ...evidence, outcome: "SLOW", message: "The HTTPS certificate expires within 14 days." };
    }
    return { ...evidence, outcome: "PASS", message: "The response met the monitor’s expectations." };
  }
  if (admitted && result.kind === "timeout") return { outcome: "FAIL", message: "The admitted HTTP request timed out." };
  if (admitted && result.failure === "tls-failure") return { outcome: "FAIL", message: "The target’s TLS connection could not be verified." };
  const message = result.failure === "rate-limit" ? "Studio execution quota prevented the check."
    : result.failure === "blocked-destination" ? "Studio’s outbound policy blocked the check."
    : result.failure === "response-limit" ? "The response exceeded Studio’s capture limits."
    : result.failure === "dns-failure" ? "DNS resolution failed. Target availability could not be established."
    : result.failure === "connection-failure" ? "The connection failed. Target availability could not be established."
    : "Studio could not complete an authorized check.";
  return { outcome: "UNKNOWN", message };
}

export function inMaintenance(row: { maintenanceFrom: Date | null; maintenanceTo: Date | null }, now: Date) {
  return Boolean(row.maintenanceFrom && row.maintenanceTo && row.maintenanceFrom <= now && row.maintenanceTo > now);
}

export function monitorState(row: { state: string; lastObservedAt: Date | null; maintenanceFrom: Date | null; maintenanceTo: Date | null },
  schedule: { paused: boolean; intervalMinutes: number | null }, last: string | null | undefined, now: Date): HealthState {
  if (schedule.paused) return "PAUSED";
  if (inMaintenance(row, now)) return "MAINTENANCE";
  if (!row.lastObservedAt || !last || !observed(last as HealthOutcome) || +now - +row.lastObservedAt > Math.max(10, 2 * (schedule.intervalMinutes ?? 5)) * 60_000) return "UNKNOWN";
  return row.state as HealthState;
}

export function healthTransition(row: { failures: number; recoveries: number; firstFailureAt: Date | null; failureLimit: number; recoveryLimit: number },
  outcome: HealthOutcome, now: Date, open: boolean) {
  if (!observed(outcome)) return { next: { failures: 0, recoveries: 0, firstFailureAt: null }, event: null } as const;
  if (outcome === "FAIL") {
    const failures = Math.min(row.failures + 1, 1_000_000), down = open || failures >= row.failureLimit;
    return { next: { state: down ? "DOWN" : "DEGRADED", failures, recoveries: 0, firstFailureAt: row.firstFailureAt ?? now, lastObservedAt: now },
      event: down && !open ? "OPENED" : null } as const;
  }
  const recoveries = outcome === "PASS" && open ? row.recoveries + 1 : 0;
  const resolved = open && outcome === "PASS" && recoveries >= row.recoveryLimit;
  return { next: { state: open && !resolved ? "DOWN" : outcome === "SLOW" ? "DEGRADED" : "OPERATIONAL",
    failures: 0, recoveries: resolved ? 0 : recoveries, firstFailureAt: null, lastObservedAt: now }, event: resolved ? "RECOVERED" : null } as const;
}
