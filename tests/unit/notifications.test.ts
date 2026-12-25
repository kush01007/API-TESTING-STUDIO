/** Purpose: Exercises notification authorization, destination policy and provider isolation without network access. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { destination, retryDelay } from "@/services/alert-destination";
import { changeNotifications, readNotifications } from "@/services/notifications";
import { platformProvider, platformCredential, sandMetadata, sandModel, providerFor, syntheticSandBase } from "@/ai/client";
import { aiKey, requireAi, sharingPolicy, checkSharing } from "@/services/ai-settings";
import { notificationText, relativeTime, type AlertEvent } from "@/features/workspace/notification-data";
import { encryptEnvironmentSecret } from "@/lib/security/environment-secrets";
import type { WorkspaceTransaction, WorkspaceAccess } from "@/services/workspace-access";
import type { WorkspaceAi } from "@/generated/prisma/client";

vi.mock("server-only", () => ({}));
const access: WorkspaceAccess = { id: randomUUID(), userId: randomUUID(), role: "VIEWER", name: "Fixture", type: "TEAM" };
const meta = { enabled: true, type: "llm", vendor_slug: "deepseek", model_slug: "deepseek-v4.1-flash-free",
  capability_tags: ["chat", "structured_output"], unified_schema: { properties: { stream: { type: "boolean" },
    response_format: { type: "object" }, max_tokens: { maximum: 384000 } } }, model_card: { prompt_token_price: "0",
    completion_token_price: "0", reasoning_price: null, base_price: null, markup_ratio: null,
    price_formula: "usage.prompt_tokens * 0 / 1000000 + usage.completion_tokens * 0 / 1000000" } };
beforeEach(() => {
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("STUDIO_EXTERNAL_API_ENABLED", "true");
  vi.stubEnv("STUDIO_EXTERNAL_API_CONTROL", "postgres");
  vi.stubEnv("STUDIO_EXTERNAL_API_POLICY", "public");
  vi.stubEnv("STUDIO_ALERT_WEBHOOK_ORIGINS", "https://example.com,https://127.0.0.1");
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

test("scopes all read mutations and count queries to one recipient in one workspace", async () => {
  const inbox = { updateMany: vi.fn(), count: vi.fn().mockResolvedValue(3) };
  const tx = { notificationInbox: inbox } as unknown as WorkspaceTransaction;
  await changeNotifications(tx, access, { action: "readAll" });
  const where = { userId: access.userId, event: { workspaceId: access.id }, readAt: null };
  expect(inbox.updateMany).toHaveBeenCalledWith({ where, data: { readAt: expect.any(Date) } });
  await expect(readNotifications(tx, access, new URLSearchParams("count"))).resolves.toEqual({ unread: 3 });
  expect(inbox.count).toHaveBeenCalledWith({ where });
  await expect(changeNotifications(tx, access, { action: "test", id: randomUUID() })).rejects.toMatchObject({ status: 403 });
});

test("rejects mismatched origins and private hosts even on the configured allowlist", () => {
  for (const url of ["https://127.0.0.1/", "https://example.com@localhost/", "http://example.com/", "https://example.com.evil.test/", "https://example.com/#private"]) {
    expect(() => destination(access.id, "webhook", url)).toThrow();
  }
  expect(() => destination(access.id, "discord", "https://example.com/api/webhooks/1/token")).toThrow();
  expect(destination(access.id, "slack", "https://hooks.slack.com/services/T/B/fixture").url.hostname).toBe("hooks.slack.com");
  expect(retryDelay(1, 0)).toBe(15);
  expect(retryDelay(3, 0.9)).toBe(69);
});

test("binds platform and encrypted credentials to their provider and rejects arbitrary base URLs", () => {
  vi.stubEnv("AI_PROVIDER", "sandbase");
  vi.stubEnv("AI_BASE_URL", "https://api.sandbase.ai/v1");
  vi.stubEnv("OPENROUTER_API_KEY", "legacy");
  vi.stubEnv("AI_API_KEY", "generic");
  expect(platformCredential("sandbase").key).toBe("generic");
  expect(platformCredential("openrouter").key).toBe("legacy");
  const encryptedKey = encryptEnvironmentSecret("fixture", access.id, "openrouter-provider");
  const row: WorkspaceAi = { workspaceId: access.id, enabled: true, allowEditors: false, zeroRetention: false, model: null,
    encryptedKey: { ...encryptedKey }, provider: "openrouter", updatedAt: new Date() };
  expect(aiKey(access.id, row)).toBe("fixture");
  expect(() => aiKey(access.id, { ...row, provider: "sandbase" })).toThrow();
  vi.stubEnv("AI_BASE_URL", "https://api.sandbase.ai.evil.test/v1");
  expect(platformProvider).toThrow();
  vi.stubEnv("AI_PROVIDER", "");
  vi.stubEnv("AI_BASE_URL", "");
  expect(platformCredential("openrouter").key).toBe("legacy");
});

test("allows standard SandBase with consent and rejects strict or stale sharing scopes", async () => {
  vi.stubEnv("STUDIO_AI_ENABLED", "true");
  vi.stubEnv("AI_PROVIDER", "sandbase");
  vi.stubEnv("AI_BASE_URL", "https://api.sandbase.ai/v1");
  vi.stubEnv("AI_API_KEY", "fixture");
  vi.stubEnv("AI_MODEL", sandModel);
  const row = { provider: "sandbase", enabled: true, zeroRetention: false, allowEditors: false } as WorkspaceAi;
  const owner = { ...access, role: "OWNER" as const };
  expect(requireAi(owner, row).provider).toBe("sandbase");
  expect(() => requireAi(owner, { ...row, zeroRetention: true })).toThrow();
  expect(() => requireAi(access, row)).toThrow();
  expect(() => requireAi({ ...access, role: "EDITOR" }, row)).toThrow();
  expect(requireAi({ ...access, role: "EDITOR" }, null).enabled).toBe(true);
  const project = randomUUID();
  const consent = sharingPolicy(owner, row, project).policy + ":chat";
  expect(() => checkSharing(owner, row, project, consent, "chat")).not.toThrow();
  expect(() => checkSharing(owner, row, project, consent, "chat:context")).toThrow();
  expect(() => checkSharing(owner, row, randomUUID(), consent, "chat")).toThrow();
  expect(() => checkSharing(owner, { ...row, provider: "openrouter" }, project, consent, "chat")).toThrow();
  const input = { key: "synthetic", model: sandMetadata(meta), context: {}, instruction: "Synthetic", schema: {}, maxTokens: 10, zeroRetention: false };
  await expect(providerFor("sandbase").complete(input)).rejects.toMatchObject({ status: 409 });
  expect(() => sandMetadata({ ...meta, model_card: { ...meta.model_card, completion_token_price: "1" } })).toThrow();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(meta)).mockResolvedValueOnce(Response.json({
    model: sandModel, choices: [{ finish_reason: "stop", message: { content: "{}" } }], usage: { total_tokens: 15 },
  }));
  const result = await syntheticSandBase(fetcher).complete(input);
  expect(result.usage.tokens).toBe(15);
  expect(fetcher.mock.calls[1][0]).toBe("https://api.sandbase.ai/v1/chat/completions");
  const body = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(body.provider).toBeUndefined();
  expect(body.response_format.json_schema.strict).toBe(true);
})

test("renders event details without inventing identities or delivery outcomes", () => {
  const event = { kind: "invitation", title: "Workspace invitation", description: "Workspace activity: accepted." } as AlertEvent;
  expect(notificationText(event, "QA")).toEqual({ title: "Invitation accepted", description: "QA" });
  expect(notificationText({ ...event, kind: "recovery", title: "Health", description: "Recovered." }, "QA"))
    .toEqual({ title: "Monitor recovered", description: "Health · Recovered." });
  expect(relativeTime("2026-01-01T12:00:00Z", Date.parse("2026-01-01T12:00:15Z"))).toBe("Just now");
});
