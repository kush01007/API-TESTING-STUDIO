/** Purpose: Verifies account recovery, Brevo payloads and settings with isolated mocked database delegates. */

import { beforeEach, expect, test, vi } from "vitest";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as resend } from "@/app/api/auth/resend-verification/route";
import * as verificationRoute from "@/app/api/auth/verify-email/route";
import { POST as correctEmail } from "@/app/api/auth/correct-email/route";

import { POST as reset } from "@/app/api/auth/reset-password/route";
import { GET as profile, PATCH as updateProfile } from "@/app/api/auth/profile/route";
import { POST as change } from "@/app/api/auth/change-password/route";
import { POST as logoutAll } from "@/app/api/auth/logout-all/route";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";

const mock = vi.hoisted(() => ({
  jar: { get: vi.fn(), set: vi.fn() },
  after: vi.fn(),
  db: {
    user: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    session: { findUnique: vi.fn(), deleteMany: vi.fn() },
    accountToken: { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: mock.after }));
vi.mock("next/headers", () => ({ cookies: async () => mock.jar }));
vi.mock("@/lib/db", () => ({ workspaceDb: () => mock.db }));
vi.mock("@/lib/security/password", () => ({
  hashPassword: async (plain: string) => plain === "A new example passphrase" ? "new-hash-fixture" : "unexpected-password",
  verifyPassword: async (plain: string, hash: string) => plain === "current passphrase" && hash === "old-hash-fixture",
}));

const verify = verificationRoute.POST;
const owner = { id: "owner-fixture", name: "<Fixture & Account>", email: "owner@example.test" };
const password = "A new example passphrase";
const sessionCookie = newOpaqueToken();

function request(data?: object, method = "POST") {
  return new Request("http://localhost:3000/api/auth/test", {
    method, body: data ? JSON.stringify(data) : undefined,
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json", "X-Studio-Request": "1" },
  });
}

function signedIn(emailVerifiedAt: Date | null) {
  mock.jar.get.mockReturnValue({ value: sessionCookie });
  mock.db.session.findUnique.mockResolvedValue({ user: { ...owner, emailVerifiedAt } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("studioAuthLimit", undefined);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "mock-neon");
  vi.stubEnv("APP_URL", "http://localhost:4123");
  vi.stubEnv("BREVO_API_KEY", "mock-brevo");
  vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.test");
  vi.stubEnv("BREVO_SENDER_NAME", "API Testing Studio");
  mock.db.$transaction.mockImplementation(async (operation) => operation(mock.db));
  mock.db.$queryRaw.mockResolvedValue([{ id: owner.id }]);
  mock.db.user.updateMany.mockResolvedValue({ count: 1 });
  mock.db.accountToken.deleteMany.mockResolvedValue({ count: 1 });
});

test("resends verification using the configured origin, escaped templates and hashed storage", async () => {
  signedIn(null);
  mock.db.user.findUnique.mockResolvedValue({ ...owner, passwordHash: "old-hash-fixture", emailVerifiedAt: null });
  const fetch = vi.fn().mockResolvedValue(Response.json({ messageId: "fixture" }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  const response = await resend(request());
  expect(response.status).toBe(200);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe("https://api.brevo.com/v3/smtp/email");
  expect(options).toMatchObject({ redirect: "error", headers: { "api-key": "mock-brevo" } });
  const mail = JSON.parse(options.body);
  expect(mail.to).toEqual([{ name: owner.name, email: owner.email }]);
  expect(mail.htmlContent).toContain("&lt;Fixture &amp; Account&gt;");
  expect(mail.htmlContent).not.toContain(owner.name);
  const payload = mail.textContent.match(/http:\/\/localhost:4123\/verify-email\/confirm#token=([\w-]{43})/);
  const stored = mock.db.accountToken.upsert.mock.calls[0][0].create;
  expect(payload).not.toBeNull();
  expect(stored).toMatchObject({ userId: owner.id, purpose: "EMAIL_VERIFICATION", email: owner.email, tokenHash: hashOpaqueToken(payload[1]) });
  expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(24 * 60 * 60_000);
  expect(await response.text()).not.toMatch(new RegExp(payload[1]));

  mock.db.accountToken.findUnique.mockResolvedValue({ createdAt: new Date() });
  expect((await resend(request())).status).toBe(429);
  expect(fetch).toHaveBeenCalledTimes(1);
});


function verificationToken(token: string, expiresAt = new Date(Date.now() + 10_000)) {
  return { userId: owner.id, email: owner.email, tokenHash: hashOpaqueToken(token), expiresAt,
    user: { email: owner.email, emailVerifiedAt: null, passwordHash: "old-hash-fixture" } };
}

test("verifies from a second browser using the signup password without creating a session", async () => {
  const token = newOpaqueToken();
  mock.db.accountToken.findUnique.mockResolvedValue(verificationToken(token));
  expect((await verify(request({ token }))).status).toBe(400);
  expect((await verify(request({ token, password: "wrong" }))).status).toBe(401);
  expect(mock.db.accountToken.deleteMany).not.toHaveBeenCalled();
  expect((await verify(request({ token, password: "current passphrase" }))).status).toBe(200);
  expect(mock.db.user.updateMany).toHaveBeenCalledWith({
    where: { id: owner.id, email: owner.email, emailVerifiedAt: null, passwordHash: "old-hash-fixture" },
    data: { emailVerifiedAt: expect.any(Date) },
  });
  expect(mock.db.session.findUnique).not.toHaveBeenCalled();
  expect(mock.jar.set).not.toHaveBeenCalled();
});

test("accepts a matching signed-in session and rejects invalid, expired or used verification links", async () => {
  const token = newOpaqueToken();
  signedIn(null);
  expect((await verify(request({ token: "invalid" }))).status).toBe(422);
  expect(mock.db.accountToken.findUnique).not.toHaveBeenCalled();
  mock.db.accountToken.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(verificationToken(token, new Date(0)));
  expect((await verify(request({ token }))).status).toBe(422);
  expect((await verify(request({ token }))).status).toBe(410);
  expect(mock.db.accountToken.deleteMany).not.toHaveBeenCalled();
  mock.db.accountToken.findUnique.mockResolvedValue(verificationToken(token));
  mock.db.accountToken.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect((await verify(request({ token }))).status).toBe(200);
  expect(mock.db.accountToken.deleteMany).toHaveBeenCalledWith({ where: {
    tokenHash: hashOpaqueToken(token), purpose: "EMAIL_VERIFICATION", email: owner.email, userId: owner.id, expiresAt: { gt: expect.any(Date) },
  } });
  expect((await verify(request({ token }))).status).toBe(422);
  expect(mock.db.user.updateMany).toHaveBeenCalledTimes(1);
});

test("rejects a stale email binding and keeps the Google-only verification session requirement", async () => {
  const token = newOpaqueToken();
  const original = verificationToken(token);
  mock.db.accountToken.findUnique.mockResolvedValueOnce({ ...original, email: "old@example.test" })
    .mockResolvedValueOnce({ ...original, user: { ...original.user, passwordHash: null } });
  expect((await verify(request({ token }))).status).toBe(422);
  expect((await verify(request({ token }))).status).toBe(403);
  expect(mock.db.accountToken.deleteMany).not.toHaveBeenCalled();
  expect(mock.db.user.updateMany).not.toHaveBeenCalled();
  expect("GET" in verificationRoute).toBe(false);
});

test("corrects a password account's address, invalidates both old token types, and sends a new link", async () => {
  signedIn(null);
  const replacement = "corrected@example.test";
  const correction = { email: " Corrected@EXAMPLE.TEST ", password: "current passphrase", userId: "ignored" };
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  const existing = { ...owner, passwordHash: "old-hash-fixture", emailVerifiedAt: null, googleSubject: null };
  mock.db.user.findUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce({ ...existing, email: replacement });
  expect((await correctEmail(request(correction))).status).toBe(200);
  expect(mock.db.user.updateMany).toHaveBeenCalledWith({
    where: { id: owner.id, email: owner.email, emailVerifiedAt: null, googleSubject: null, passwordHash: existing.passwordHash },
    data: { email: replacement },
  });
  expect(mock.db.accountToken.deleteMany).toHaveBeenCalledWith({ where: { userId: owner.id } });
  expect(mock.db.accountToken.upsert).toHaveBeenCalledWith(expect.objectContaining({
    create: expect.objectContaining({ email: replacement, tokenHash: expect.any(String) }),
  }));
  expect(JSON.parse(fetch.mock.calls[0][1].body).to).toMatchObject([{ email: replacement }]);
  const oldToken = newOpaqueToken();
  const oldRecord = verificationToken(oldToken);
  mock.db.accountToken.findUnique.mockResolvedValue({ ...oldRecord, user: { ...oldRecord.user, email: replacement } });
  expect((await verify(request({ token: oldToken }))).status).toBe(422);
});

test("rejects unauthorized, verified, Google-linked and duplicate address corrections", async () => {
  const input = { email: "corrected-again@example.test", password: "current passphrase" };
  expect((await correctEmail(request(input))).status).toBe(401);
  signedIn(null);
  const existing = { ...owner, passwordHash: "old-hash-fixture", emailVerifiedAt: null, googleSubject: null };
  mock.db.user.findUnique.mockResolvedValueOnce({ ...existing, emailVerifiedAt: new Date() })
    .mockResolvedValueOnce({ ...existing, googleSubject: "linked-account" }).mockResolvedValue(existing);
  expect((await correctEmail(request(input))).status).toBe(403);
  expect((await correctEmail(request(input))).status).toBe(403);
  expect((await correctEmail(request({ ...input, password: "wrong" }))).status).toBe(401);
  mock.db.user.updateMany.mockRejectedValue({ code: "P2002" });
  expect((await correctEmail(request(input))).status).toBe(409);
  expect(mock.db.accountToken.deleteMany).not.toHaveBeenCalled();
});

test("returns identical recovery responses for a password account, Google-only account and unknown address", async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  mock.db.user.findUnique.mockImplementation(async ({ where }) => where.email === owner.email ? { id: owner.id } : null);
  const results = [];
  for (const email of [owner.email, "google-only@example.test", "unknown@example.test"]) {
    const response = await forgot(request({ email }));
    expect(response.status).toBe(202);
    results.push(await response.json());
  }
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toEqual(results[2]);
  expect(mock.db.user.findUnique).not.toHaveBeenCalled();
  mock.db.user.findUnique.mockResolvedValueOnce({ id: owner.id })
    .mockResolvedValueOnce({ ...owner, passwordHash: "old-hash-fixture", emailVerifiedAt: null });
  for (const [deliver] of mock.after.mock.calls) await deliver();
  expect(mock.db.user.findUnique).toHaveBeenCalledWith({
    where: { email: "google-only@example.test", passwordHash: { not: null } }, select: { id: true },
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body).textContent).toContain("http://localhost:4123/reset-password#token=");
  const stored = mock.db.accountToken.upsert.mock.calls[0][0].create;
  expect(stored.purpose).toBe("PASSWORD_RESET");
  expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(30 * 60_000);
});

test("resets password once and revokes all sessions while rejecting expired and invalid tokens", async () => {
  const token = newOpaqueToken();
  const input = { token, password, confirmPassword: password };
  const tokenHash = hashOpaqueToken(token);
  expect((await reset(request({ ...input, token: "bad" }))).status).toBe(400);
  mock.db.accountToken.findUnique.mockResolvedValueOnce(null);
  expect((await reset(request(input))).status).toBe(400);
  expect(mock.db.accountToken.findUnique).toHaveBeenCalledWith(expect.objectContaining({
    where: { tokenHash, purpose: "PASSWORD_RESET", expiresAt: { gt: expect.any(Date) } },
  }));
  mock.db.accountToken.findUnique.mockResolvedValue({ userId: owner.id, email: owner.email, tokenHash });
  mock.db.accountToken.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect((await reset(request(input))).status).toBe(200);
  expect(mock.db.user.updateMany).toHaveBeenCalledWith({
    where: { id: owner.id, email: owner.email, passwordHash: { not: null } }, data: { passwordHash: "new-hash-fixture" },
  });
  expect(mock.db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: owner.id } });
  expect((await reset(request(input))).status).toBe(400);
  expect(mock.db.session.deleteMany).toHaveBeenCalledTimes(1);
});

test("restricts first password setup to the verified account that owns the separate token", async () => {
  const token = newOpaqueToken();
  const input = { token, setup: true, password, confirmPassword: password };
  expect((await reset(request(input))).status).toBe(401);
  signedIn(new Date());
  mock.db.accountToken.findUnique.mockResolvedValue({ userId: "another-user", email: owner.email, tokenHash: hashOpaqueToken(token) });
  expect((await reset(request(input))).status).toBe(400);
  expect(mock.db.user.updateMany).not.toHaveBeenCalled();
  mock.db.accountToken.findUnique.mockResolvedValue({ userId: owner.id, email: owner.email, tokenHash: hashOpaqueToken(token) });
  expect((await reset(request(input))).status).toBe(200);
  expect(mock.db.accountToken.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ purpose: "PASSWORD_SETUP" }) }));
  expect(mock.db.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
    id: owner.id, email: owner.email, passwordHash: null, googleSubject: { not: null }, emailVerifiedAt: { not: null },
  } }));
  expect(mock.db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: owner.id } });
});

test("rejects recovery for a Google-only account even if a stale reset token exists", async () => {
  const token = newOpaqueToken();
  mock.db.accountToken.findUnique.mockResolvedValue({ userId: owner.id, email: owner.email, tokenHash: hashOpaqueToken(token) });
  mock.db.user.updateMany.mockResolvedValue({ count: 0 });
  expect((await reset(request({ token, password, confirmPassword: password }))).status).toBe(400);
  expect(mock.db.session.deleteMany).not.toHaveBeenCalled();
});

test("requires a session for basic settings and ignores client-provided user identity or email changes", async () => {
  expect((await profile(request(undefined, "GET"))).status).toBe(401);
  expect((await updateProfile(request({ name: "Injected" }, "PATCH"))).status).toBe(401);
  expect((await logoutAll(request())).status).toBe(401);
  signedIn(new Date());
  mock.db.user.findUnique.mockResolvedValue({ ...owner, createdAt: new Date(), emailVerifiedAt: new Date(),
    passwordHash: "old-hash-fixture", googleSubject: "subject-fixture" });
  const body = await (await profile(request(undefined, "GET"))).json();
  expect(body.account).toMatchObject({ ...owner, emailVerified: true, methods: { google: true, password: true } });
  expect(JSON.stringify(body)).not.toMatch(/old-hash-fixture|subject-fixture/);
  mock.db.user.update.mockResolvedValue({ id: owner.id, name: "Updated", email: owner.email });
  expect((await updateProfile(request({ name: " Updated ", userId: "someone-else", email: "wrong@example.test" }, "PATCH"))).status).toBe(200);
  expect(mock.db.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: owner.id }, data: { name: "Updated" } }));
});

test("requires the current password to change it and scopes all-session revocation to the current account", async () => {
  signedIn(new Date());
  const input = { currentPassword: "wrong passphrase", password, confirmPassword: password };
  mock.db.user.findUnique.mockResolvedValueOnce({ passwordHash: null });
  expect((await change(request(input))).status).toBe(409);
  mock.db.user.findUnique.mockResolvedValue({ passwordHash: "old-hash-fixture" });
  expect((await change(request(input))).status).toBe(401);
  expect(mock.db.user.updateMany).not.toHaveBeenCalled();
  expect((await change(request({ ...input, currentPassword: "current passphrase" }))).status).toBe(200);
  expect(mock.db.accountToken.deleteMany).toHaveBeenCalledWith({ where: { userId: owner.id, purpose: "PASSWORD_RESET" } });
  expect((await logoutAll(request({ userId: "someone-else" }))).status).toBe(204);
  expect(mock.db.session.deleteMany.mock.calls).toEqual([
    [{ where: { userId: owner.id } }], [{ where: { userId: owner.id } }],
  ]);
  expect(mock.jar.set).toHaveBeenLastCalledWith("studio-session", "", expect.objectContaining({ maxAge: 0 }));
});
