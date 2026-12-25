/** Purpose: Reads the deployment allowlists and resource ceilings for hosted execution. */

import "server-only";
import { networkInterfaces } from "node:os";
import { isIP } from "node:net";
import { SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { assertPublicHost, canonicalTarget, targetHostname } from "./outbound-destination";

const limits = {
  REQUEST_BYTES: [384 * 1024, 384 * 1024], UPLOAD_BYTES: [256 * 1024, 256 * 1024],
  WIRE_RESPONSE_BYTES: [256 * 1024, 1024 * 1024], DECODED_RESPONSE_BYTES: [256 * 1024, 256 * 1024],
  DNS_MS: [2_000, 10_000], CONNECT_MS: [4_000, 15_000], REQUEST_MS: [30_000, 60_000],
  RUN_MS: [60_000, 120_000], REDIRECTS: [3, 5], CASES: [25, 25], STEPS: [10, 10],
  GLOBAL_CONCURRENT: [12, 32], ACCOUNT_CONCURRENT: [2, 8], WORKSPACE_CONCURRENT: [5, 16],
  ACCOUNT_HOPS_PER_MINUTE: [60, 300], WORKSPACE_HOPS_PER_MINUTE: [180, 900],
  DESTINATION_HOPS_PER_MINUTE: [60, 300], GLOBAL_HOPS_PER_MINUTE: [600, 3600],
  HOPS_PER_RUN: [40, 100], RETENTION_HOURS: [24, 168],
} as const;

export type ExternalConfiguration = {
  policy: "public" | "restricted";
  control: "postgres" | "local";
  origins: ReadonlySet<string>;
  workspaces: ReadonlySet<string>;
  ports: ReadonlySet<string>;
  egress?: { ipv4?: string; ipv6?: string; dns: string[] };
  limits: Record<keyof typeof limits, number>;
};

const list = (value: string | undefined) => value?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];

export function workspacePermitted(config: ExternalConfiguration, workspaceId: string) {
  return config.policy === "public" || config.workspaces.has(workspaceId.toLowerCase());
}

export function destinationPermitted(config: ExternalConfiguration, url: URL) {
  return config.ports.has(url.port || (url.protocol === "https:" ? "443" : "80")) &&
    (config.policy === "public" || config.origins.has(url.origin));
}

export function externalConfiguration(): ExternalConfiguration | undefined {
  if (process.env.STUDIO_EXTERNAL_API_ENABLED !== "true" || process.env.WORKSPACE_PERSISTENCE_ENABLED !== "true") return;
  try {
    const policy = process.env.STUDIO_EXTERNAL_API_POLICY ?? "restricted";
    const control = process.env.STUDIO_EXTERNAL_API_CONTROL ?? "postgres";
    if (policy !== "public" && policy !== "restricted") return;
    if (control !== "postgres" && !(control === "local" && process.env.NODE_ENV === "development")) return;
    let egress: ExternalConfiguration["egress"];
    if (process.env.NODE_ENV === "production") {
      if (process.env.STUDIO_EXTERNAL_EGRESS_VERIFIED !== "true") return;
      const ipv4 = process.env.STUDIO_EXTERNAL_EGRESS_IPV4?.trim() || undefined;
      const ipv6 = process.env.STUDIO_EXTERNAL_EGRESS_IPV6?.trim() || undefined;
      const dns = list(process.env.STUDIO_EXTERNAL_EGRESS_DNS);
      if ((!ipv4 && !ipv6) || !dns.length || dns.length > 4 || dns.some((ip) => isIP(ip) === 4 ? !ipv4 : isIP(ip) === 6 ? !ipv6 : true)) return;
      const interfaces = Object.values(networkInterfaces()).flatMap((values) => values ?? []);
      if ([ipv4, ipv6].some((ip, index) => ip && (isIP(ip) !== (index ? 6 : 4) ||
          !interfaces.some((item) => !item.internal && item.address === ip)))) return;
      egress = { ipv4, ipv6, dns };
    }
    const configuredPorts = list(process.env.STUDIO_EXTERNAL_API_PORTS ?? "80,443");
    if (!configuredPorts.length || configuredPorts.some((port) => !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return;
    const ports = new Set(configuredPorts);
    const origins = new Set(list(process.env.STUDIO_EXTERNAL_API_ORIGINS).map((value) => {
      const url = canonicalTarget(value);
      assertPublicHost(targetHostname(url));
      if (![url.origin, url.origin + "/"].includes(value) || !ports.has(url.port || (url.protocol === "https:" ? "443" : "80"))) throw new Error();
      return url.origin;
    }));
    const workspaces = new Set(list(process.env.STUDIO_EXTERNAL_API_WORKSPACES).map((id) => id.toLowerCase()));
    if ((policy === "restricted" && (!origins.size || !workspaces.size)) || origins.size > 100 || workspaces.size > 100 ||
      [...workspaces].some((id) => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))) return;
    const effective = Object.entries(limits).map(([key, [initial, max]]) => {
      const raw = process.env["STUDIO_EXTERNAL_" + key];
      const value = raw === undefined ? initial : Number(raw);
      if (raw !== undefined && !/^\d+$/.test(raw) || !Number.isInteger(value) || value < (key === "REDIRECTS" ? 0 : 1) || value > max) throw new Error();
      return [key, value];
    });
    return { policy, control, origins, workspaces, ports, egress, limits: Object.fromEntries(effective) as ExternalConfiguration["limits"] };
  } catch { return undefined; }
}

export function developmentSandbox(url: URL) {
  return process.env.NODE_ENV === "development" && url.origin === SANDBOX_ORIGIN;
}
