/** Purpose: Verifies defensive destination checks, pinning, redirects and resource limits using isolated fixtures. */

import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import type { Client } from "undici";
import { buildHttpRequest } from "../../src/engine/executor/requestPayload";
import { executeRequest, TransportError } from "../../src/engine/executor/requestExecutor";
import { runWorkflow } from "../../src/engine/chaining/workflowRunner";
import type { HttpRequest } from "../../src/engine/types/request.types";
import { externalConfiguration } from "../../src/lib/security/outbound-config";
import { canonicalTarget, publicAddress, resolvePublicDestination, type ResolveAddresses } from "../../src/lib/security/outbound-destination";
import { chargeExternalHop, reserveExternalRun } from "../../src/lib/security/outbound-quota";
import { externalTransport, hostedExecution, pinnedLookup } from "../../src/lib/security/outbound-transport";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const workspaceId = "00000000-0000-4000-8000-00000000a099";
const origin = "https://api.example.com";
const other = "https://second.example.com";
const actor = { userId: "isolated-report-user", workspaceId };
const address = "93.184.216.34";
const target = { url: origin + "/items", method: "GET" };
const resolve = async () => [address];
const configuration = () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("STUDIO_EXTERNAL_API_CONTROL", "local");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("STUDIO_EXTERNAL_API_ENABLED", "true");
  vi.stubEnv("STUDIO_EXTERNAL_API_WORKSPACES", workspaceId);
  vi.stubEnv("STUDIO_EXTERNAL_API_ORIGINS", origin + "," + other + ",http://api.example.com");
  return externalConfiguration()!;
};

function clientFixture(replies: { status?: number; headers?: Record<string, string>; chunks?: Buffer[] }[]) {
  const request = vi.fn(async () => {
    const reply = replies.shift()!;
    return { statusCode: reply.status ?? 200, headers: reply.headers ?? {}, body: Readable.from(reply.chunks ?? []) };
  });
  const destroy = vi.fn().mockResolvedValue(undefined);
  const connect = vi.fn(() => ({ request, destroy }) as unknown as Client);
  return { request, destroy, connect };
}

async function context(request: HttpRequest, signal = AbortSignal.timeout(4_000)) {
  const { outgoing, requestBytes } = buildHttpRequest(request);
  return { outgoing, request, bytes: await requestBytes, signal };
}

test("requires explicit workspace, port and public origin configuration", () => {
  expect(configuration().limits.REQUEST_MS).toBe(30_000);
  vi.stubEnv("STUDIO_EXTERNAL_API_ORIGINS", "https://api.example.com:8443");
  expect(externalConfiguration()).toBeUndefined();
  vi.stubEnv("STUDIO_EXTERNAL_API_PORTS", "8443");
  expect(externalConfiguration()?.origins.has("https://api.example.com:8443")).toBe(true);
  vi.stubEnv("STUDIO_EXTERNAL_DNS_MS", "0");
  expect(externalConfiguration()).toBeUndefined();
  vi.stubEnv("STUDIO_EXTERNAL_DNS_MS", "2000");
  vi.stubEnv("STUDIO_EXTERNAL_API_ORIGINS", "http://127.0.0.1:8443");
  expect(externalConfiguration()).toBeUndefined();
});

test("classifies public addresses and rejects non-public and ambiguous destinations", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "168.63.129.16", "224.0.0.1", "192.0.2.1",
    "100.64.0.1", "::1", "::ffff:93.184.216.34", "fc00::1", "fe80::1", "ff02::1", "2001:db8::1", "3fff::1"]) {
    expect(publicAddress(ip), ip).toBe(false);
  }
  expect(publicAddress(address)).toBe(true);
  expect(publicAddress("2606:4700::1111")).toBe(true);
  for (const url of ["ftp://api.example.com", "https://user:password@api.example.com", "http://127.1", "http://2130706433",
    "https:\\api.example.com", "https://api.example.com:0443", "https://api.example.com./items"]) {
    expect(() => canonicalTarget(url)).toThrow("HTTP or HTTPS URL");
  }
});

test("validates every DNS answer before opening a connection and uses only the pinned address", async () => {
  const config = configuration();
  const fixture = clientFixture([{}]);
  const mixed = externalTransport(config, actor, async () => [address, "fd00::1"], fixture.connect);
  await expect(mixed(await context(target))).rejects.toMatchObject({ failure: "blocked-destination" });
  expect(fixture.connect).not.toHaveBeenCalled();
  const outbound = externalTransport(config, actor, resolve, fixture.connect);
  await outbound(await context(target));
  expect(fixture.connect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hostname: "api.example.com" }),
    { address, family: 4 }, config.limits);
  const lookup = pinnedLookup("api.example.com", { address, family: 4 });
  const all = vi.fn();
  lookup("api.example.com", { all: true }, all);
  expect(all).toHaveBeenCalledWith(null, [{ address, family: 4 }]);
  const changed = vi.fn();
  lookup("second.example.com", {}, changed);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ code: "ENOTFOUND" }), "", 0);
  expect(fixture.destroy).toHaveBeenCalledOnce();
});

test("rejects missing project, wrong workspace and managed headers before DNS or a connection", async () => {
  const cfg = configuration();
  const fixture = clientFixture([]);
  const dns = vi.fn(resolve);
  const wrong = externalTransport(cfg, { ...actor, workspaceId: "other" }, dns, fixture.connect);
  await expect(wrong(await context(target))).rejects.toMatchObject({ failure: "blocked-destination" });
  const allowed = externalTransport(cfg, actor, dns, fixture.connect);
  const protectedHeaders: Record<string, string>[] = [{ host: "second.example.com" }, { "x-studio-auth": "test" }, { cookie: "__Host-studio-session=fixture" }];
  for (const headers of protectedHeaders) {
    await expect(allowed(await context({ ...target, headers }))).rejects.toMatchObject({ failure: "request-limit" });
  }
  const result = await executeRequest(target, undefined, hostedExecution(actor));
  expect(result).toMatchObject({ failure: "unavailable" });
  expect(dns).not.toHaveBeenCalled();
  expect(fixture.connect).not.toHaveBeenCalled();
});

test("redirects independently resolve approved origins and clear configured credentials across them", async () => {
  const cfg = configuration();
  const fixture = clientFixture([{ status: 303, headers: { location: other + "/done" } }, { status: 200 }]);
  const dns = vi.fn<ResolveAddresses>().mockResolvedValue([address]);
  const sent: HttpRequest = { ...target, method: "POST", body: { sensitive: "fixture" }, maxRedirects: 2, cookies: [{ key: "sid", value: "fixture" }],
    auth: { type: "api-key", location: "header", name: "x-custom-key", value: "fixture" } };
  const result = await externalTransport(cfg, actor, dns, fixture.connect)(await context(sent));
  expect(result.redirects).toEqual([{ status: 303, from: origin, to: other, followed: true }]);
  expect(fixture.request).toHaveBeenNthCalledWith(1, expect.objectContaining({ method: "POST", body: expect.any(Buffer),
    headers: expect.objectContaining({ cookie: "sid=fixture", "x-custom-key": "fixture" }) }));
  expect(fixture.request).toHaveBeenNthCalledWith(2, expect.objectContaining({ method: "GET", path: "/done", body: null,
    headers: { "accept-encoding": "gzip, deflate, br" } }));
  expect(dns.mock.calls.map(([hostname]) => hostname)).toEqual(["api.example.com", "second.example.com"]);
});

test("stops a downgrade, an unapproved origin, upload replay, loops and excess redirects", async () => {
  const cfg = configuration();
  const cases: [HttpRequest, string, RegExp][] = [
    [target, "http://api.example.com/items", /HTTPS-to-HTTP/],
    [target, "https://third.example.com/items", /external execution policy/],
    [target, origin + "/items", /loop/],
    [{ ...target, method: "PUT", payload: { kind: "binary", file: { name: "fixture.bin", mediaType: "application/octet-stream", base64: "YQ==" } } }, origin + "/again", /uploaded file/],
  ];
  for (const [request, location, reason] of cases) {
    const fixture = clientFixture([{ status: 307, headers: { location } }]);
    const result = await externalTransport(cfg, actor, resolve, fixture.connect)(await context({ ...request, maxRedirects: 1 }));
    expect(result.redirects?.[0]).toMatchObject({ followed: false, reason: expect.stringMatching(reason) });
    expect(fixture.connect).toHaveBeenCalledOnce();
  }
  const fixture = clientFixture([{ status: 301, headers: { location: "/second" } }, { status: 301, headers: { location: "/third" } }]);
  const result = await externalTransport(cfg, actor, resolve, fixture.connect)(await context({ ...target, maxRedirects: 1 }));
  expect(result.redirects?.[1].reason).toMatch(/limit/);
  expect(fixture.connect).toHaveBeenCalledTimes(2);
});

test("public policy accepts a new workspace and fails closed without shared admission or production egress", async () => {
  configuration();
  vi.stubEnv("STUDIO_EXTERNAL_API_POLICY", "public");
  vi.stubEnv("STUDIO_EXTERNAL_API_CONTROL", "postgres");
  vi.stubEnv("STUDIO_EXTERNAL_API_WORKSPACES", "");
  vi.stubEnv("STUDIO_EXTERNAL_API_ORIGINS", "");
  const cfg = externalConfiguration()!;
  const newActor = { ...actor, workspaceId: "00000000-0000-4000-8000-00000000b001" };
  const fixture = clientFixture([{}]);
  const dns = vi.fn(resolve);
  const projectId = "project";
  await expect(externalTransport(cfg, newActor, dns, fixture.connect)(await context(target)))
    .rejects.toMatchObject({ failure: "unavailable" });
  expect(dns).not.toHaveBeenCalled();
  const permit = {
    beforeDns: vi.fn(),
    beforeConnect: vi.fn().mockRejectedValueOnce(new TransportError("unavailable", "Shared execution controls are unavailable.")),
  };
  const send = externalTransport(cfg, newActor, dns, fixture.connect, { projectId, permit });
  await expect(send(await context(target))).rejects.toMatchObject({ failure: "unavailable" });
  expect(fixture.connect).not.toHaveBeenCalled();
  await send(await context(target));
  expect(permit.beforeDns).toHaveBeenCalledWith(projectId, "api.example.com");
  expect(permit.beforeConnect).toHaveBeenCalledWith(projectId, address);
  expect(fixture.connect).toHaveBeenCalledOnce();
  await expect(send(await context({ ...target, url: origin + ":8443" }))).rejects.toMatchObject({ failure: "blocked-destination" });
  vi.stubEnv("NODE_ENV", "production");
  expect(externalConfiguration()).toBeUndefined();
});

test("bounds request, upload, encoded response and decompressed response bytes", async () => {
  const cfg = configuration();
  cfg.limits.REQUEST_BYTES = 80;
  cfg.limits.UPLOAD_BYTES = 1;
  cfg.limits.WIRE_RESPONSE_BYTES = 64;
  cfg.limits.DECODED_RESPONSE_BYTES = 80;
  const gzip = gzipSync("x".repeat(500));
  const fixture = clientFixture([{ chunks: [Buffer.alloc(65)] }, { headers: { "content-encoding": "gzip" }, chunks: [gzip] }]);
  const send = externalTransport(cfg, actor, resolve, fixture.connect);
  await expect(send(await context({ ...target, method: "POST", body: { a: "x".repeat(90) } }))).rejects.toMatchObject({ failure: "request-limit" });
  await expect(send(await context({ ...target, method: "PUT", payload: { kind: "binary",
    file: { name: "fixture.bin", mediaType: "application/octet-stream", base64: "YWI=" } } }))).rejects.toMatchObject({ failure: "request-limit" });
  await expect(send(await context(target))).rejects.toMatchObject({ failure: "response-limit" });
  await expect(send(await context(target))).rejects.toMatchObject({ failure: "response-limit" });
  expect(fixture.connect).toHaveBeenCalledTimes(2);
  expect(fixture.destroy).toHaveBeenCalledTimes(2);
});

test("returns safe DNS and TLS diagnostics and releases an aborted stream", async () => {
  const cfg = configuration();
  const fixture = clientFixture([{}]);
  fixture.request.mockRejectedValueOnce(Object.assign(new Error("private TLS diagnostic"), { code: "CERT_HAS_EXPIRED" }));
  const transport = externalTransport(cfg, actor, resolve, fixture.connect);
  await expect(transport(await context(target))).rejects.toMatchObject({ failure: "tls-failure", message: expect.not.stringContaining("private") });
  const stalledDns = (_: string, signal: AbortSignal) => new Promise<string[]>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  await expect(resolvePublicDestination(canonicalTarget(origin), AbortSignal.timeout(300), 5, stalledDns)).rejects.toMatchObject({ failure: "dns-failure" });
  fixture.request.mockImplementationOnce(async () => ({ statusCode: 200, headers: {}, body: new Readable({ read() {} }) }));
  const result = await executeRequest({ ...target, timeoutMs: 20 }, undefined, { transport });
  expect(result.kind).toBe("timeout");
  expect(fixture.destroy).toHaveBeenCalledTimes(2);
});

test("enforces account and workspace quotas and releases concurrency slots", () => {
  const { limits } = configuration();
  limits.ACCOUNT_CONCURRENT = 1;
  limits.WORKSPACE_CONCURRENT = 1;
  limits.ACCOUNT_HOPS_PER_MINUTE = 1;
  limits.WORKSPACE_HOPS_PER_MINUTE = 1;
  const release = reserveExternalRun(actor, limits)!;
  expect(reserveExternalRun({ userId: "peer", workspaceId: workspaceId.toUpperCase() }, limits)).toBeUndefined();
  expect(reserveExternalRun({ ...actor, workspaceId: "second" }, limits)).toBeUndefined();
  release();
  reserveExternalRun(actor, limits)?.();
  chargeExternalHop(actor, limits, 1000);
  expect(() => chargeExternalHop(actor, limits, 1001)).toThrow("limit reached");
  expect(() => chargeExternalHop({ userId: "peer", workspaceId: workspaceId.toUpperCase() }, limits, 1002)).toThrow("limit reached");
  expect(() => chargeExternalHop(actor, limits, 61000)).not.toThrow();
});

test("revalidates an extracted workflow destination before connecting the next step", async () => {
  const cfg = configuration();
  const fixture = clientFixture([{ chunks: [Buffer.from(JSON.stringify({ next: other + "/resource" }))],
    headers: { "content-type": "application/json" } }]);
  const dns = vi.fn(async (hostname: string) => hostname === "second.example.com" ? ["fd00::1"] : [address]);
  const transport = externalTransport(cfg, actor, dns, fixture.connect);
  const result = await runWorkflow({ timeoutMs: 500, steps: [
    { id: "one", name: "First", request: target, assertions: [{ type: "status", expected: 200 }], extract: [{ name: "next", path: "body.next" }] },
    { id: "two", name: "Second", request: { url: "{{next}}", method: "GET" }, assertions: [{ type: "status", expected: 200 }] },
  ] }, undefined, undefined, undefined, { transport });
  expect(result.steps.map((step) => step.status)).toEqual(["PASS", "ERROR"]);
  expect(result.steps[1].message).toMatch(/outside the public network policy/);
  expect(fixture.connect).toHaveBeenCalledOnce();
});
