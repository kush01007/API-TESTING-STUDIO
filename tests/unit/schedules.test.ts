/** Purpose: Covers scheduling time rules, idempotent admission, overlap and bounded retry bookkeeping. */

import { randomUUID } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import type { CiJob, TestSchedule } from "@/generated/prisma/client";
import { dueScheduleRun, nextScheduleRun, scheduleRules, upcomingScheduleRuns } from "@/services/schedule-clock";
import { enqueueSchedule, finishScheduleRun } from "@/services/schedule-queue";
import type { WorkspaceTransaction } from "@/services/workspace-access";

vi.mock("server-only", () => ({}));

const start = new Date("2026-03-07T14:00:00.000Z");
const cron = (value: string) => ({ cadence: "cron", cron: value, timezone: "America/New_York" });

test("uses wall clock time for cron and does not repeat the folded DST hour", () => {
  const rules = scheduleRules(cron("0 9 * * *"), start);
  expect(nextScheduleRun(rules, start)?.toISOString()).toBe("2026-03-08T13:00:00.000Z");
  const fall = new Date("2026-10-31T08:00:00.000Z");
  const fold = upcomingScheduleRuns(scheduleRules(cron("30 1 * * *"), fall), fall);
  expect(fold.slice(0, 2).map((date) => date.toISOString())).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
  expect(() => scheduleRules(cron("* * * * *"), start)).toThrow("five minutes");
  expect(() => scheduleRules(cron("0 0 9 * * *"), start)).toThrow("five-field");
  expect(() => scheduleRules(cron("0 9 30 FEB *"), start)).toThrow("invalid");
  expect(() => scheduleRules({ ...cron("0 0 * * *"), timezone: "Invented/Zone" }, start)).toThrow("IANA");
});

test("applies bounded start and end dates, stable intervals, and at most one missed catch-up", () => {
  const rule = scheduleRules({ cadence: "interval", intervalMinutes: 15, timezone: "UTC", startsAt: "2026-03-07T15:00:00.000Z",
    endsAt: "2026-03-07T16:00:00.000Z" }, start);
  const upcoming = upcomingScheduleRuns(rule, start);
  expect(upcoming[0].toISOString()).toBe("2026-03-07T15:00:00.000Z");
  expect(upcoming).toHaveLength(5);
  expect(nextScheduleRun(rule, upcoming[4])).toBeNull();
  const now = new Date("2026-03-07T15:49:00.000Z");
  expect(dueScheduleRun(rule, upcoming[0], now)).toEqual({ skipped: true, intendedAt: upcoming[0] });
  expect(dueScheduleRun({ ...rule, missedPolicy: "latest" }, upcoming[0], now)).toEqual({ skipped: false, intendedAt: upcoming[3] });
  expect(dueScheduleRun(rule, upcoming[4], new Date("2026-03-07T16:01:00.000Z")).skipped).toBe(true);
});

const scope = { id: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID() };
const row = { ...scope, name: "Health", targetRevision: start.toISOString(), revision: 1 } as TestSchedule;
const occurrence = { id: randomUUID(), trigger: "clock" as const, intendedAt: start, attempt: 0 };
const job = { id: occurrence.id, source: "SCHEDULED", startedAt: start } as CiJob;
const tx = { $queryRaw: vi.fn(), scheduleRun: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
  ciJob: { create: vi.fn() }, testSchedule: { update: vi.fn() } };
const client = tx as unknown as WorkspaceTransaction;
beforeEach(() => vi.resetAllMocks());

test("replays a submission with the same ID without claiming queue capacity again", async () => {
  tx.scheduleRun.findUnique.mockResolvedValue({ ...occurrence, scheduleId: row.id, projectId: row.projectId, state: "QUEUED" });
  await expect(enqueueSchedule(client, row, occurrence)).resolves.toMatchObject({ id: occurrence.id });
  expect(tx.ciJob.create).not.toHaveBeenCalled();
  expect(tx.$queryRaw).not.toHaveBeenCalled();
});

test("records overlapping clock occurrences as skipped and rejects overlapping Run Now submissions", async () => {
  tx.scheduleRun.count.mockResolvedValue(1);
  tx.scheduleRun.create.mockResolvedValue({ state: "SKIPPED" });
  await expect(enqueueSchedule(client, row, occurrence)).resolves.toMatchObject({ state: "SKIPPED" });
  await expect(enqueueSchedule(client, row, { ...occurrence, trigger: "manual" })).rejects.toMatchObject({ status: 409 });
  expect(tx.ciJob.create).not.toHaveBeenCalled();
});

test("records cancelled and ambiguous outcomes without retry and defers explicit read-only retries", async () => {
  tx.scheduleRun.findUnique.mockResolvedValue({ ...occurrence, scheduleId: row.id, scheduleRevision: row.revision });
  await finishScheduleRun(client, job, "CANCELLED", { retrySafe: true });
  await finishScheduleRun(client, job, "ERROR", { message: "Unknown outcome" });
  expect(tx.testSchedule.update).not.toHaveBeenCalled();
  tx.$queryRaw.mockResolvedValue([{ id: row.id }]);
  await finishScheduleRun(client, job, "FAILED", { retrySafe: true, historyId: job.id });
  expect(tx.testSchedule.update).toHaveBeenCalledWith({ where: { id: row.id }, data: { retryAt: expect.any(Date), retryFor: start, retryAttempt: 1 } });
});
