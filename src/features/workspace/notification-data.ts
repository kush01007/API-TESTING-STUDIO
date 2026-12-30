/** Purpose: Shares notification filters, delivery states and alert settings across the Workbench. */

export function notificationText(event: AlertEvent, workspace: string) {
  const activity = /^Workspace activity: (.+)\.$/.exec(event.description)?.[1];
  if (event.kind === "invitation" || event.kind === "membership") {
    const titles: Record<string, string> = { accepted: "Invitation accepted", cancelled: "Invitation revoked", invited: "Invitation created",
      resent: "Invitation renewed", left: "Member left", removed: "Member removed", "role changed": "Member role changed" };
    if (activity && titles[activity]) return { title: titles[activity], description: workspace };
  }
  const titles: Partial<Record<AlertEvent["kind"], string>> = { recovery: "Monitor recovered", downtime: "Monitor down",
    scheduled: "Scheduled test failed", degraded: "Monitor degraded", latency: "High response time", certificate: "Certificate expiring",
    blocked: "Check unavailable", failure: "Execution failed", regression: "Regression failed", workflow: "Workflow failed" };
  return titles[event.kind] ? { title: titles[event.kind], description: event.title + " · " + event.description } :
    { title: event.title, description: event.description };
}

export function relativeTime(date: string, now: number) {
  const seconds = Math.round((Date.parse(date) - now) / 1000);
  if (Math.abs(seconds) < 60) return "Just now";
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (Math.abs(seconds) < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (Math.abs(seconds) < 86400) return formatter.format(Math.round(seconds / 3600), "hour");
  return formatter.format(Math.round(seconds / 86400), "day");
}

export const alertKinds = {
  contract: "Contract violation", breaking: "Breaking changes",
  downtime: "API down", degraded: "API degraded", recovery: "Recovery", latency: "High latency",
  certificate: "Certificate expiry", scheduled: "Scheduled failure", workflow: "Workflow failure",
  regression: "Regression failure", failure: "Execution failure", repeated: "Repeated failures",
  blocked: "Blocked execution", invitation: "Invitation", membership: "Membership change", quota: "AI quota",
} as const;
export const severities = ["info", "warning", "critical"] as const;
export const channels = ["email", "slack", "discord", "webhook"] as const;
export type AlertTarget = { id: string; name: string; projectId: string };
export type AlertEvent = { id: string; kind: keyof typeof alertKinds | "test"; title: string; description: string;
  severity: string; createdAt: string; resourceId: string | null; projectId: string | null; historyId: string | null; readAt: string | null };
export type AlertRule = { id: string; name: string; enabled: boolean; kinds: string[]; severity: string; cooldown: number;
  threshold: number; recovery: boolean; mutedUntil: string | null; channelIds: string[]; lastEvent: string | null;
  projectId: string | null; resourceId: string | null; revision: number };
export type Channel = { id: string; name: string; kind: string; enabled: boolean; revision: number };
export type Preferences = { enabled: boolean; email: boolean; timezone: string; quietFrom: number | null; quietTo: number | null; snoozeUntil: string | null };
export type AlertSettings = { preferences: Preferences; owner: boolean; rules: AlertRule[]; destinations: Channel[];
  projects: { id: string; name: string }[]; targets: AlertTarget[]; deliveries: { id: string; label: string; state: string; reason: string | null;
  createdAt: string; attempts: number; event: Pick<AlertEvent, "title" | "kind">; retryable: boolean }[]; more: boolean };
