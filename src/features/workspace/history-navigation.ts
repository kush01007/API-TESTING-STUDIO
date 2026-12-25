/** Purpose: Shares calendar filters between Analytics and the History toolbar. */

import type { HistoryOutcome } from "./history-data";
import { calendarBoundary } from "./history-dates";

export type HistoryFilterState = { project: string; q: string; kind: string; status: string; environment: string; start: string; end: string; sort: string; source?: string };
export const emptyHistoryFilters: HistoryFilterState = { project: "", q: "", kind: "", status: "", environment: "", start: "", end: "", sort: "newest" };

export function historyFilterQuery(state: HistoryFilterState) {
  const { start, end, ...filters } = state;
  if (start && end && start > end) throw new Error("The end date must be on or after the start date.");
  const params = new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])));
  if (start) params.set("from", calendarBoundary(start));
  if (end) params.set("to", calendarBoundary(end, true));
  return params.toString();
}

export function analyticsHistoryFilters(project: string, range: { start: string; end: string }, status?: HistoryOutcome, day?: string): HistoryFilterState {
  return { ...emptyHistoryFilters, project, start: day ?? range.start, end: day ?? range.end, status: status ?? "" };
}
