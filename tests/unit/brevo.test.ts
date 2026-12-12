/** Purpose: Verifies Brevo startup diagnostics, message acceptance and redaction with fixture responses. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { register } from "@/instrumentation";
import { checkBrevoConnectivity, sendTransactionalEmail } from "@/lib/email/brevo";

vi.mock("server-only", () => ({}));

const key = "test-key-must-stay-private";
const recipient = { email: "recipient@example.test", name: "Private recipient" };
const link = "https://studio.example.test/reset-password#token=private-token";
const mail = { subject: "Private subject", textContent: link, htmlContent: `<a href="${link}">Reset</a>` };

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("BREVO_API_KEY", key);
  vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.test");
  vi.stubEnv("BREVO_SENDER_NAME", "Private sender");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => { vi.restoreAllMocks(); });

function terminalOutput() {
  return [...vi.mocked(console.info).mock.calls, ...vi.mocked(console.warn).mock.calls].flat().join("\n");
}

test("checks authenticated API connectivity separately at startup without sending mail", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ delivered: 123 }));
  vi.stubGlobal("fetch", fetch);
  await register();
  expect(fetch).toHaveBeenCalledExactlyOnceWith("https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1", expect.objectContaining({
    headers: { "api-key": key, Accept: "application/json" }, redirect: "error", signal: expect.any(AbortSignal),
  }));
  expect(terminalOutput()).toContain("Configuration present");
  expect(terminalOutput()).toContain("API connectivity check passed");
  expect(terminalOutput()).not.toContain("123");
  expect(terminalOutput()).not.toContain(key);
});

test("logs missing variable names and skips the connectivity probe without a key", async () => {
  vi.stubEnv("BREVO_API_KEY", "");
  vi.stubEnv("BREVO_SENDER_NAME", " ");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await register();
  expect(terminalOutput()).toContain("Missing BREVO_API_KEY, BREVO_SENDER_NAME");
  expect(terminalOutput()).toContain("connectivity check skipped");
  expect(fetch).not.toHaveBeenCalled();
});

test("logs a Brevo message ID and distinguishes acceptance from delivery", async () => {
  const id = "<202612100900.12@smtp-relay.mailin.fr>";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ messageId: id, body: link }, { status: 201 })));
  expect(await sendTransactionalEmail(recipient, mail)).toBe(true);
  expect(terminalOutput()).toContain(id);
  expect(terminalOutput()).toContain("Email accepted (HTTP 201)");
  expect(terminalOutput()).toContain("Delivery is unconfirmed");
  expect(terminalOutput()).not.toContain(link);
  expect(terminalOutput()).not.toContain(recipient.email);
});

test("keeps successful sends successful when the response has no safe message ID", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ messageId: link }, { status: 201 }))
    .mockResolvedValueOnce(new Response("unreadable provider response", { status: 201 }))
    .mockResolvedValueOnce(Response.json({ messageId: `<${key}@example.test>` }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ messageId: `<${recipient.email}>` }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  for (let index = 0; index < 4; index += 1) expect(await sendTransactionalEmail(recipient, mail)).toBe(true);
  expect(vi.mocked(console.info)).toHaveBeenCalledTimes(4);
  expect(terminalOutput()).not.toMatch(/Message ID|private-token|test-key-must-stay-private|unreadable provider response/);
  expect(terminalOutput()).not.toContain(recipient.email);
});

test("uses safe status and timeout descriptions instead of provider or exception text", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ message: key }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ message: link }, { status: 429 }))
    .mockRejectedValueOnce(new DOMException(link, "TimeoutError"));
  vi.stubGlobal("fetch", fetch);
  await checkBrevoConnectivity();
  expect(await sendTransactionalEmail(recipient, mail)).toBe(false);
  expect(await sendTransactionalEmail(recipient, mail)).toBe(false);
  expect(terminalOutput()).toContain("API connectivity check failed (HTTP 401)");
  expect(terminalOutput()).toContain("Email submission failed (HTTP 429). Brevo rate limit reached.");
  expect(terminalOutput()).toContain("The request timed out");
  expect(terminalOutput()).not.toContain(key);
  expect(terminalOutput()).not.toContain(link);
});

test.each([
  [403, { code: "permission_denied", message: key }, "Brevo reported insufficient permissions"],
  [403, { code: "forbidden", message: `Access denied for resource "transactionalEmail". ${key}` }, "Brevo reported insufficient permissions"],
  [403, { code: "unauthorized", message: "We have detected you are using an unrecognized IP address 192.0.2.100" }, "Brevo blocked the server's IP address"],
  [401, { code: "unauthorized", message: `We have detected you are using an unrecognised IP address 192.0.2.100. ${link}` }, "Brevo blocked the server's IP address"],
  [401, { code: "unauthorized", message: "Key not found" }, "Brevo did not recognize the API key"],
  [403, { code: "unauthorized", message: "not verified or IP not authorized" }, "Access denied without a specific reason"],
] as const)("classifies HTTP %i using only recognized provider details", async (status, body, hint) => {
  const fetch = vi.fn().mockImplementation(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  await checkBrevoConnectivity();
  expect(await sendTransactionalEmail(recipient, mail)).toBe(false);
  expect(vi.mocked(console.warn)).toHaveBeenCalledTimes(2);
  for (const [entry] of vi.mocked(console.warn).mock.calls) expect(entry).toContain(hint);
  expect(terminalOutput()).not.toContain(key);
  expect(terminalOutput()).not.toContain(link);
  expect(terminalOutput()).not.toContain("192.0.2.100");
});

test("skips startup probes and keeps submission diagnostics silent in production", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const fetch = vi.fn().mockResolvedValue(Response.json({ messageId: "<1.2@relay.example.test>" }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  await register();
  await checkBrevoConnectivity();
  expect(await sendTransactionalEmail(recipient, mail)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(terminalOutput()).toBe("");
});
