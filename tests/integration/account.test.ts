/** Purpose: Exercises account routes and session behavior with real cryptography and mocked persistence. */

import { createHash, randomBytes } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { verifyPassword } from "@/lib/security/password";

const mock = vi.hoisted(() => ({
  cookie: { get: vi.fn(), set: vi.fn() },
  db: {
    user: { create: vi.fn(), findUnique: vi.fn() },
    session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
    workspace: { upsert: vi.fn() },
    workspaceMember: { upsert: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => mock.cookie }));
vi.mock("@/lib/db", () => ({ workspaceDb: () => mock.db }));

const user = { id: "account-id", name: "Test Account", email: "account@example.test" };
const password = "Vivid moonlit gallery";
const data = { name: " Test Account ", email: " ACCOUNT@EXAMPLE.TEST ", password, confirmPassword: password };

function request(method = "POST", body?: object, headers = {
  Origin: "http://localhost:3000", "X-Studio-Request": "1",
}) {
  return new Request("http://localhost:3000/api/auth/check", {
    method, headers: { "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body),
  });
}

function digest(token: string) { return createHash("sha256").update(token).digest("hex"); }

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "configured-for-mocks");
  vi.stubEnv("BREVO_API_KEY", "");
  mock.db.$transaction.mockImplementation(async (operation) => operation(mock.db));
  mock.db.$queryRaw.mockResolvedValue([{ id: user.id }]);
  mock.db.user.create.mockResolvedValue(user);
});

test("registers a normalized account and stores a password hash and session hash only", async () => {
  const response = await signup(request("POST", data));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ user });
  const written = mock.db.user.create.mock.calls[0][0].data;
  expect(written).toEqual({ name: user.name, email: user.email, passwordHash: expect.stringMatching(/^scrypt-v1\$/) });
  expect(mock.db.workspace.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { id: user.id }, update: {},
    create: { id: user.id, name: "Personal workspace", type: "PERSONAL" } }));
  expect(mock.db.workspaceMember.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: {},
    create: { workspaceId: user.id, userId: user.id, role: "OWNER" } }));
  expect(await verifyPassword(password, written.passwordHash)).toBe(true);
  const [name, token, attributes] = mock.cookie.set.mock.calls[0];
  expect(name).toBe("studio-session");
  expect(attributes).toMatchObject({ httpOnly: true, secure: false, sameSite: "lax", path: "/", expires: expect.any(Date) });
  expect(mock.db.session.create).toHaveBeenCalledWith({
    data: { userId: user.id, tokenHash: digest(token), expiresAt: attributes.expires }, select: { id: true },
  });
  expect(attributes.expires.getTime() - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60_000);
});

test.each([
  { name: " " }, { email: "name@example" }, { confirmPassword: "different" },
  { password: "short", confirmPassword: "short" }, { password: "x".repeat(257) },
])("rejects invalid registration without creating an account", async (invalid) => {
  expect((await signup(request("POST", { ...data, ...invalid }))).status).toBe(400);
  expect(mock.db.user.create).not.toHaveBeenCalled();
});

test("handles duplicate normalized emails at the database uniqueness boundary", async () => {
  mock.db.user.create.mockRejectedValue({ code: "P2002", detail: "hidden implementation detail" });
  const response = await signup(request("POST", data));
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain("hidden implementation detail");
  expect(mock.db.session.create).not.toHaveBeenCalled();
});

test("logs in, rotates the previous session, and sets a host-prefixed Secure cookie in production", async () => {
  await signup(request("POST", data));
  const previous = mock.cookie.set.mock.calls[0][1];
  mock.cookie.get.mockReturnValue({ value: previous });
  mock.db.user.findUnique.mockResolvedValue({ ...user, passwordHash: mock.db.user.create.mock.calls[0][0].data.passwordHash });
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("STUDIO_ORIGIN", "https://studio.example.test");
  const response = await login(request("POST", { email: data.email, password }, {
    Origin: "https://studio.example.test", "X-Studio-Request": "1",
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ user });
  expect(mock.db.session.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: digest(previous) } });
  expect(mock.cookie.set).toHaveBeenLastCalledWith("__Host-studio-session", expect.not.stringMatching(previous), expect.objectContaining({ secure: true }));
  const freshToken = mock.cookie.set.mock.calls.at(-1)?.[1];
  mock.cookie.get.mockReturnValue({ value: freshToken });
  mock.db.session.findUnique.mockResolvedValue({ user: { ...user, emailVerifiedAt: new Date() } });
  const verified = await session(request("GET", undefined, { Origin: "https://studio.example.test", "X-Studio-Request": "1" }));
  expect(await verified.json()).toEqual({ user: { ...user, emailVerified: true } });
});

test("returns identical failures for unknown accounts, legacy accounts, and incorrect passwords", async () => {
  await signup(request("POST", { ...data, email: "other@example.test" }));
  const hash = mock.db.user.create.mock.calls[0][0].data.passwordHash;
  const expected = { message: "Email or password is incorrect." };
  for (const account of [null, { ...user, passwordHash: null }, { ...user, passwordHash: hash }]) {
    mock.db.user.findUnique.mockResolvedValue(account);
    const response = await login(request("POST", { email: user.email, password: "incorrect" }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual(expected);
  }
  expect(mock.db.session.create).toHaveBeenCalledTimes(1);
});

test("does not create a new session if the verified password was concurrently replaced", async () => {
  await signup(request("POST", { ...data, email: "concurrent@example.test" }));
  const oldHash = mock.db.user.create.mock.calls[0][0].data.passwordHash;
  mock.db.user.findUnique.mockResolvedValueOnce({ ...user, passwordHash: oldHash })
    .mockResolvedValueOnce({ passwordHash: "replacement-hash" });
  expect((await login(request("POST", { email: "concurrent@example.test", password }))).status).toBe(401);
  expect(mock.db.session.create).toHaveBeenCalledTimes(1);
});

test("checks expiration and rejects missing, malformed, unknown or revoked session tokens", async () => {
  expect((await session(request("GET"))).status).toBe(401);
  mock.cookie.get.mockReturnValue({ value: "malformed" });
  expect((await session(request("GET"))).status).toBe(401);
  expect(mock.db.session.findUnique).not.toHaveBeenCalled();

  const token = randomBytes(32).toString("base64url");
  const expiration = Date.now() + 10_000;
  mock.cookie.get.mockReturnValue({ value: token });
  mock.db.session.findUnique.mockImplementation(async ({ where }) =>
    where.tokenHash === digest(token) && where.expiresAt.gt.getTime() < expiration ? { user: { ...user, emailVerifiedAt: null } } : null);
  expect(await (await session(request("GET"))).json()).toEqual({ user: { ...user, emailVerified: false } });
  expect(mock.db.session.findUnique).toHaveBeenCalledWith({
    where: { tokenHash: digest(token), expiresAt: { gt: expect.any(Date) },
      user: { OR: [{ passwordHash: { not: null } }, { googleSubject: { not: null } }] } },
    select: { user: { select: { id: true, name: true, email: true, emailVerifiedAt: true } } },
  });
  mock.cookie.get.mockReturnValueOnce({ value: randomBytes(32).toString("base64url") });
  expect((await session(request("GET"))).status).toBe(401);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(expiration);
    expect((await session(request("GET"))).status).toBe(401);
  } finally {
    vi.useRealTimers();
  }
  mock.db.session.deleteMany.mockImplementation(async () => { mock.db.session.findUnique.mockResolvedValue(null); });
  expect((await logout(request())).status).toBe(204);
  expect(mock.db.session.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: digest(token) } });
  expect(mock.cookie.set).toHaveBeenCalledWith("studio-session", "", expect.objectContaining({ maxAge: 0, path: "/" }));
  expect((await session(request("GET"))).status).toBe(401);
});

test("rejects mutations with missing or foreign origin or a missing CSRF header", async () => {
  for (const headers of [
    { Origin: "", "X-Studio-Request": "1" }, { Origin: "null", "X-Studio-Request": "1" },
    { Origin: "http://127.0.0.1:3000", "X-Studio-Request": "1" }, { Origin: "http://localhost:3000", "X-Studio-Request": "" },
  ]) {
    expect((await signup(request("POST", data, headers))).status).toBe(403);
    expect((await logout(request("POST", undefined, headers))).status).toBe(403);
  }
  expect(mock.db.user.create).not.toHaveBeenCalled();
  expect(mock.db.session.deleteMany).not.toHaveBeenCalled();
});
