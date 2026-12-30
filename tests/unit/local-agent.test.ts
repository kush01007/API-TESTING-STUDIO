/** Purpose: Verifies device lease authentication and private HTTP policy on controlled loopback fixtures. */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { localPolicy, executeLocal } from "../../packages/cli/src/agent-transport";
import { acceptTask } from "../../packages/cli/src/agent";
import { sign, permits, type Permissions, type Task } from "../../src/engine/local/protocol";
import { resolveRequest } from "../../src/engine/chaining/variableResolver";

const identity = { id: randomUUID(), userId: randomUUID() };
const session = randomUUID();
const token = "test-device-key";
const rules: Permissions = { headless: false, origins: [], types: ["request"] };
let origin = "";
const fixture = createServer((req, res) => {
  if (req.url === "/slow") return;
  if (req.url === "/redirect" || req.url === "/different") {
    res.writeHead(302, { location: req.url === "/redirect" ? "/ok" : "http://127.0.0.1:1/" }).end();
    return;
  }
  if (req.url === "/echo") { res.end(req.headers.authorization); return; }
  if (req.url === "/large") { res.end("a".repeat(256 * 1024 + 1)); return; }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: true, method: req.method, cookie: req.headers.cookie }));
});

beforeAll(async () => {
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = fixture.address();
  if (!address || typeof address === "string") throw new Error("Fixture unavailable.");
  origin = "http://127.0.0.1:" + address.port;
});
afterAll(() => { fixture.closeAllConnections(); fixture.close(); vi.unstubAllEnvs(); });

function task(path = "/ok"): Task {
  return { id: randomUUID(), userId: identity.userId, deviceId: identity.id, session, sessionId: randomUUID(),
    workspaceId: randomUUID(), projectId: randomUUID(), executionId: randomUUID(), lease: randomUUID(), source: "LOCAL",
    kind: "request", expires: Date.now() + 10_000, request: { method: "GET", url: origin + path, maxRedirects: 2 } };
}

it("rejects modified, expired, repeated, foreign and unattended jobs", () => {
  const seen = new Map<string, number>();
  const check = (value: Task, signature = sign(token, value)) => acceptTask(value, signature, token, session, identity, rules, seen);
  const job = task();
  expect(check({ ...job, request: { ...job.request, method: "DELETE" } }, sign(token, job))).toBe(false);
  expect(check({ ...job, expires: Date.now() - 1 })).toBe(false);
  expect(check({ ...job, deviceId: randomUUID() })).toBe(false);
  expect(check({ ...job, userId: randomUUID() })).toBe(false);
  expect(check({ ...job, session: randomUUID() })).toBe(false);
  expect(check({ ...job, source: "CLI" })).toBe(false);
  expect(check(job)).toBe(true);
  expect(check(job)).toBe(false);
  const headless = { ...rules, headless: true, workspace: job.workspaceId, project: job.projectId };
  expect(permits(headless, { ...job, source: "SCHEDULED" })).toBe(true);
  expect(permits(headless, { ...job, source: "CLI", projectId: randomUUID() })).toBe(false);
  expect(permits(headless, job)).toBe(false);
});

it("rejects public, link-local, metadata, unsafe ports, malformed and mixed DNS origins before connecting", async () => {
  for (const origin of ["ftp://127.0.0.1", "http://169.254.169.254", "http://168.63.129.16", "http://127.0.0.1:5432",
    "http://[::ffff:127.0.0.1]", "http://[fe80::1]", "http://127.1", "https://user@localhost", "https://localhost/path", "http://8.8.8.8"])
    await expect(localPolicy([origin])).rejects.toThrow();
  await expect(localPolicy(["http://fixture.test"], [], undefined, async () => [
    { address: "127.0.0.1", family: 4 }, { address: "8.8.8.8", family: 4 },
  ])).rejects.toThrow();
  await expect(localPolicy(["http://[::1]", "http://192.168.1.1", "https://[fd00::1]"])).resolves.toBeDefined();
});

it("pins DNS answers and prevents cross-origin redirects or unapproved targets", async () => {
  const policy = await localPolicy([origin]);
  const signal = new AbortController().signal;
  const reply = await executeLocal(task("/redirect"), policy, signal);
  expect(reply).toMatchObject({ status: 200, redirects: [{ followed: true }] });
  expect(await executeLocal(task("/different"), policy, signal)).toEqual({ failure: "blocked-destination" });
  const dns = vi.fn().mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]).mockResolvedValueOnce([{ address: "127.0.0.2", family: 4 }]);
  const url = origin.replace("127.0.0.1", "fixture.test");
  const pinned = await localPolicy([url], [], undefined, dns);
  expect(await executeLocal({ ...task(), request: { method: "GET", url } }, pinned, signal)).toEqual({ failure: "blocked-destination" });
});

it("substitutes only locally approved credential references and refuses to return an echoed secret", async () => {
  vi.stubEnv("LOCAL_TEST", "fixture-only-secret");
  const policy = await localPolicy([origin], ["LOCAL_TEST"]);
  const job = task("/echo");
  job.request = resolveRequest({ ...job.request, auth: { type: "bearer", token: "{{LOCAL_TEST}}" } }, new Map(), { local: true });
  expect(JSON.stringify(job)).not.toContain("fixture-only-secret");
  expect(await executeLocal(job, policy, new AbortController().signal)).toEqual({ failure: "response-limit" });
  expect(() => resolveRequest({ ...job.request, url: origin + "/{{LOCAL_TEST}}" }, new Map(), { local: true })).toThrow();
  expect(() => resolveRequest({ ...job.request, url: origin + "/{{LOCAL_TEST}}" }, new Map())).toThrow();
});

it("distinguishes cancellation, timeout and response size limits", async () => {
  const policy = await localPolicy([origin]);
  const stop = new AbortController();
  const job = task("/slow");
  const pending = executeLocal(job, policy, stop.signal);
  setTimeout(() => stop.abort(), 20);
  expect(await pending).toEqual({ failure: "cancelled" });
  job.request.timeoutMs = 20;
  expect(await executeLocal(job, policy, new AbortController().signal)).toEqual({ failure: "timeout" });
  expect(await executeLocal(task("/large"), policy, new AbortController().signal)).toEqual({ failure: "response-limit" });
});
