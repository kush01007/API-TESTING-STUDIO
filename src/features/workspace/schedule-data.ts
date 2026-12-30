/** Purpose: Defines the shared schedule target, form and execution history contracts. */

export const scheduleKinds = ["requests", "suites", "workflows", "baselines"] as const;
export type ScheduleKind = (typeof scheduleKinds)[number];
export const scheduleLabels = { requests: "Saved request", suites: "Test suite", workflows: "Workflow", baselines: "Regression baseline" };
export type ScheduleTarget = { kind: ScheduleKind; id: string; name?: string };
export type ScheduleRules = {
  cadence: "interval" | "cron"; intervalMinutes: number | null; cron: string | null; timezone: string;
  startsAt: Date | null; endsAt: Date | null; anchor: Date; missedPolicy: "skip" | "latest";
};
export type ScheduleOccurrence = { id: string; intendedAt: string; trigger: string; attempt: number; state: string; historyId: string | null;
  startedAt: string | null; finishedAt: string | null; message: string | null };
export type ScheduleItem = {
  id: string; name: string; targetKind: ScheduleKind; targetId: string; targetName: string; targetRevision: string; localDeviceId?: string | null;
  environmentId: string | null; environmentName: string | null; timezone: string; startsAt: string | null; endsAt: string | null;
  cadence: "interval" | "cron"; intervalMinutes: number | null; cron: string | null; nextRunAt: string | null;
  paused: boolean; missedPolicy: "skip" | "latest"; retries: number; allowWrites: boolean; revision: number; last: ScheduleOccurrence | null;
};
