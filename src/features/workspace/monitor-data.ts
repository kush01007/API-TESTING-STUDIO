/** Purpose: Shares health states, monitor settings and evidence summaries with Workbench. */

export const healthLabels = { OPERATIONAL: "Operational", DEGRADED: "Degraded", DOWN: "Down", UNKNOWN: "Unknown", PAUSED: "Paused", MAINTENANCE: "Maintenance" } as const;
export type HealthState = keyof typeof healthLabels;
export type HealthOutcome = "PASS" | "SLOW" | "FAIL" | "UNKNOWN" | "MAINTENANCE" | "CANCELLED";
export type HealthObservation = { outcome: HealthOutcome; message: string; responseMs?: number; httpStatus?: number; certificateExpiresAt?: Date };
export const monitorRanges = [24, 168, 720] as const;
export type MonitorRange = (typeof monitorRanges)[number];
export type MonitorCheck = { id: string; intendedAt: string; startedAt: string | null; finishedAt: string | null;
  historyId: string | null; state: string; healthOutcome: HealthOutcome | null; healthState: HealthState | null;
  responseMs: number | null; httpStatus: number | null; certificateExpiresAt: string | null; message: string | null };
export type MonitorIncident = { id: string; openedAt: string; firstFailureAt: string; resolvedAt: string | null; durationMs: number;
  reason: string; resolution: string | null; openingCheckId: string; closingCheckId: string | null };
export type MonitorSummary = { id: string; name: string; endpoint: string; revision: number; allowWrites: boolean; paused: boolean;
  state: HealthState; archived: boolean; nextRunAt: string | null; intervalMinutes: number; failures: number; maintenanceFrom: string | null;
  maintenanceTo: string | null; certificateExpiresAt: string | null; last: MonitorCheck | null; uptime: number | null;
  timeline: { at: string; outcome: HealthOutcome }[] };
export type MonitorDetail = { monitor: MonitorSummary; configuration: { requestId: string | null; standalone: unknown; environmentId: string | null;
  environmentName: string | null; checks: { statuses: number[]; assertions: unknown[] }; timeoutMs: number; latencyMs: number | null;
  failureLimit: number; recoveryLimit: number }; checks: MonitorCheck[]; incidents: MonitorIncident[]; hasMore: boolean; hasMoreIncidents: boolean;
  retained: { since: string; successes: number; failures: number; unknown: number; maintenance: number; uptime: number | null;
    average: number | null; min: number | null; max: number | null } | null;
  metrics: { successes: number; failures: number; unknown: number; maintenance: number; average: number | null; min: number | null;
    max: number | null; p50: number | null; p95: number | null; p99: number | null; downtimeMs: number;
    activeIncidents: number; resolvedIncidents: number }; trend: { time: string; ms: number | null; outcome: HealthOutcome }[] };
