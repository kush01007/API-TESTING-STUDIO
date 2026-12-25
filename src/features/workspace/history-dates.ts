/** Purpose: Converts local calendar selections into inclusive-start, exclusive-end instants. */

export function localDay(date: Date) {
  const part = (value: number) => String(value).padStart(2, "0");
  return [String(date.getFullYear()).padStart(4, "0"), part(date.getMonth() + 1), part(date.getDate())].join("-");
}

export function calendarRange(days: number, now = new Date()) {
  const first = new Date(now);
  first.setDate(first.getDate() - days + 1);
  return { start: localDay(first), end: localDay(now) };
}

export function calendarBoundary(value: string, after = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Enter valid calendar dates.");
  const date = new Date(value + "T00:00:00");
  if (!Number.isFinite(date.getTime()) || localDay(date) !== value) throw new Error("Enter valid calendar dates.");
  if (after) date.setDate(date.getDate() + 1);
  return date.toISOString();
}
