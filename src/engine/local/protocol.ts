/** Purpose: Defines the versioned, authenticated wire format for private device jobs. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { HttpRequest } from "../types/request.types";
import type { RedirectHop, TransportFailure } from "../types/response.types";

export const agentVersion = "0.2.0";
export const agentTypes = ["request", "assert", "suites", "workflows", "baselines", "case"] as const;
export const heartbeatMs = 15_000;
export const leaseMs = 9_000;
export const maxRequestMs = 30_000;
export const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export type Permissions = { origins: string[]; headless: boolean; workspace?: string; project?: string; types: string[] };
export type LocalScope = {
  userId: string; workspaceId: string; projectId: string; deviceId: string; executionId: string; sessionId: string;
  source: string; kind: string; retain?: boolean; deviceName?: string;
};
export type Task = LocalScope & { id: string; session: string; lease: string; expires: number; request: HttpRequest };
export type Reply = { failure: TransportFailure | "cancelled" | "timeout" } |
  { status: number; headers: [string,string][]; body: string; redirects: RedirectHop[]; durationMs: number; bytes: number };

export function permits(policy: Permissions, task: Pick<LocalScope, "source" | "kind" | "workspaceId" | "projectId">) {
  if (!policy.types.includes(task.kind) || (policy.workspace && policy.workspace !== task.workspaceId) ||
    (policy.project && policy.project !== task.projectId)) return false;
  return task.source === "LOCAL" ? !policy.headless :
    policy.headless && ["CLI", "GITHUB", "SCHEDULED"].includes(task.source) && !!policy.workspace && !!policy.project;
}

export function sign(token: string, value: unknown) {
  return createHmac("sha256", token).update(JSON.stringify(value)).digest("hex");
}

export function signed(token: string, value: unknown, signature: unknown) {
  return typeof signature === "string" && /^[a-f0-9]{64}$/.test(signature) &&
    timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(token, value), "hex"));
}

export const failures = {
  "invalid-url": "Enter a valid local HTTP or HTTPS URL.",
  "blocked-destination": "The Local Agent has not authorized this destination, port or redirect.",
  unavailable: "Local Agent disconnected or unavailable. Check Manage → Integrations.",
  "dns-failure": "The Local Agent could not resolve the approved host.",
  "connection-failure": "Target server unavailable. Check the address, port and service.",
  "tls-failure": "TLS verification failed. Check the certificate and development CA.",
  "request-limit": "The local request or secret exceeds policy limits.",
  "response-limit": "The local response exceeds the capture limit or contains protected data.",
  "rate-limit": "The Local Agent is busy. Try again after the current execution.",
  cancelled: "Local execution cancelled.",
  timeout: "The local request timed out.",
} as const;
