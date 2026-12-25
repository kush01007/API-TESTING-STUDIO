/** Purpose: Restricts user-configured destinations to authorized HTTPS delivery endpoints. */

import "server-only";
import { canonicalTarget, assertPublicHost, targetHostname } from "@/lib/security/outbound-destination";
import { externalConfiguration, workspacePermitted, destinationPermitted } from "@/lib/security/outbound-config";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

export function destination(workspaceId: string, kind: string, raw: string) {
  const config = externalConfiguration();
  try {
    const url = canonicalTarget(raw);
    assertPublicHost(targetHostname(url));
    if (!config || config.control !== "postgres" || !workspacePermitted(config, workspaceId) || !destinationPermitted(config, url) ||
      url.protocol !== "https:" || url.port || raw.includes("#") || raw.length > 2048) throw new Error();
    const valid = kind === "slack" ? url.origin === "https://hooks.slack.com" && /^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url.pathname) && !url.search
      : kind === "discord" ? url.origin === "https://discord.com" && /^\/api\/webhooks\/\d+\/[\w.-]+$/.test(url.pathname) && !url.search
        : kind === "webhook" && process.env.STUDIO_ALERT_WEBHOOK_ORIGINS?.split(",").some((origin) => origin.trim() === url.origin);
    if (!valid) throw new Error();
    return { config, url };
  } catch {
    throw new WorkspaceInputError("Choose a permitted HTTPS webhook with the correct channel format and approved origin.");
  }
}

export function retryDelay(attempt: number, random = Math.random()) {
  return Math.min(900, 15 * 2 ** (attempt - 1)) + Math.floor(random * 10);
}
