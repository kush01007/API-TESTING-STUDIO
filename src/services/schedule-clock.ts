/** Purpose: Validates bounded scheduling rules and computes UTC instants with IANA timezone rules. */

import { CronExpressionParser } from "cron-parser";
import type { ScheduleRules } from "@/features/workspace/schedule-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

const minute = 60_000;
const date = (value: unknown, label: string) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) throw new WorkspaceInputError(`${label} must be a valid UTC date.`);
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed) || parsed.toISOString() !== value) throw new WorkspaceInputError(`${label} must be a valid UTC date.`);
  return parsed;
};

function iterator(rule: ScheduleRules, currentDate: number) {
  return CronExpressionParser.parse(rule.cron!, { currentDate: new Date(currentDate), tz: rule.timezone });
}

export function scheduleRules(input: Record<string, unknown>, now = new Date()): ScheduleRules {
  const { cadence, timezone, missedPolicy = "skip" } = input;
  if (cadence !== "interval" && cadence !== "cron") throw new WorkspaceInputError("Choose interval or cron scheduling.");
  if (missedPolicy !== "skip" && missedPolicy !== "latest") throw new WorkspaceInputError("Select a missed-run policy.");
  if (typeof timezone !== "string" || timezone.length > 80 || !/^[A-Za-z][\w/+.-]+$/.test(timezone)) throw new WorkspaceInputError("Choose an IANA timezone.");
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); }
  catch { throw new WorkspaceInputError("Choose an IANA timezone."); }
  const startsAt = date(input.startsAt, "Start date"), endsAt = date(input.endsAt, "End date");
  if (startsAt && endsAt && startsAt > endsAt) throw new WorkspaceInputError("The end date must follow the start date.");
  const anchor = startsAt ?? now;
  const common = { cadence, timezone, startsAt, endsAt, anchor, missedPolicy } as const;
  if (cadence === "interval") {
    const interval = input.intervalMinutes;
    if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 5 || interval > 43_200) {
      throw new WorkspaceInputError("Choose an interval between 5 minutes and 30 days.");
    }
    return { ...common, intervalMinutes: interval, cron: null };
  }
  const cron = typeof input.cron === "string" ? input.cron.trim().replace(/\s+/g, " ") : "";
  if (!cron || cron.length > 120 || cron.split(" ").length !== 5 || !/^[0-9A-Z*,/#? -]+$/i.test(cron) || /\bH\b/i.test(cron)) {
    throw new WorkspaceInputError("Enter a five-field cron expression without random offsets.");
  }
  const rule = { ...common, intervalMinutes: null, cron };
  try {
    const parsed = iterator(rule, +now);
    const minutes = parsed.fields.minute.values;
    if (!minutes.length || minutes.some((value, i) => (minutes[i + 1] ?? minutes[0] + 60) - value < 5)) {
      throw new WorkspaceInputError("Cron runs must be at least five minutes apart.");
    }
    parsed.next();
  } catch (error) {
    if (error instanceof WorkspaceInputError) throw error;
    throw new WorkspaceInputError("The cron expression is invalid or has no upcoming occurrence.");
  }
  return rule;
}

export function nextScheduleRun(rule: ScheduleRules, after: Date) {
  const timestamp = Math.max(+after, rule.startsAt ? +rule.startsAt - 1 : -Infinity);
  let next: Date;
  if (rule.intervalMinutes) {
    const interval = rule.intervalMinutes * minute;
    const n = Math.max(rule.startsAt ? 0 : 1, Math.floor((timestamp - +rule.anchor) / interval) + 1);
    next = new Date(+rule.anchor + n * interval);
  } else {
    try { next = iterator(rule, timestamp).next().toDate(); }
    catch { return null; }
  }
  return !rule.endsAt || next <= rule.endsAt ? next : null;
}

export function upcomingScheduleRuns(rule: ScheduleRules, after: Date) {
  const dates: Date[] = [];
  for (let i = 0; i < 5; i++) {
    const time = nextScheduleRun(rule, dates.at(-1) ?? after);
    if (!time) break;
    dates.push(time);
  }
  return dates;
}

export function dueScheduleRun(rule: ScheduleRules, due: Date, now: Date) {
  if (rule.endsAt && now > rule.endsAt) return { intendedAt: due, skipped: true };
  if (+now - +due <= 5 * minute) return { intendedAt: due, skipped: false };
  if (rule.missedPolicy === "skip") return { intendedAt: due, skipped: true };
  const intendedAt = rule.intervalMinutes
    ? new Date(+rule.anchor + Math.floor((+now - +rule.anchor) / (rule.intervalMinutes * minute)) * rule.intervalMinutes * minute)
    : iterator(rule, +now + 1).prev().toDate();
  return { intendedAt, skipped: false };
}
