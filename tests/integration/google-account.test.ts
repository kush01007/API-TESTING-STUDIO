/** Purpose: Checks real OIDC validation against signed mock Google tokens and mocked account persistence. */

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { POST as start } from "@/app/api/auth/google/start/route";
import { GET as callback } from "@/app/api/auth/google/callback/route";
import { googleIdentity } from "@/lib/auth/google";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";

const mock = vi.hoisted(() => ({
  jar: { get: vi.fn(), set: vi.fn() },
  db: {
    user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    session: { create: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn() },
    workspace: { upsert: vi.fn() },
    workspaceMember: { upsert: vi.fn() },
    googleLinkEvent: { create: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => mock.jar }));
vi.mock("@/lib/db", () => ({ workspaceDb: () => mock.db }));
vi.mock("@/lib/security/password", () => ({ verifyPassword: async (input: string) => input === "correct password" }));

const issuer = "https://accounts.google.com";
const studio = "http://localhost:3000";
const clientId = "test-google-client";
const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...key.publicKey.export({ format: "jwk" }), kid: "fixture-key", alg: "RS256", use: "sig" };
const account = { id: "account-a", name: "Example User", email: "someone@gmail.com", emailVerifiedAt: new Date() };
const cookie = new Map<string, string>();
let authUrl: URL;
let claimsOverride: Record<string, unknown> = {};
let wrongSignature = false;
let fetchMock: ReturnType<typeof vi.fn>;

function claims(nonce: string) {
  const iat = Math.floor(Date.now() / 1000);
  return { iss: issuer, sub: "stable-provider-id", aud: clientId, iat, exp: iat + 600, nonce,
    email: account.email, email_verified: true, name: account.name, ...claimsOverride };
}

function signedJwt(value: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "RS256", kid: "fixture-key" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  const message = `${header}.${body}`;
  return `${message}.${sign("RSA-SHA256", Buffer.from(message), (wrongSignature ? otherKey : key).privateKey).toString("base64url")}`;
}

beforeEach(() => {
  vi.resetAllMocks();
  cookie.clear();
  claimsOverride = {};
  wrongSignature = false;
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "mock-connection");
  vi.stubEnv("APP_URL", studio);
  vi.stubEnv("GOOGLE_CLIENT_ID", clientId);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret-fixture");
  mock.jar.get.mockImplementation((name: string) => cookie.has(name) ? { value: cookie.get(name) } : undefined);
  mock.jar.set.mockImplementation((name, value) => { if (value) cookie.set(name, value); else cookie.delete(name); });
  mock.db.$transaction.mockImplementation(async (operation) => operation(mock.db));
  mock.db.$queryRaw.mockResolvedValue([{ id: account.id }]);
  mock.db.user.create.mockResolvedValue(account);
  fetchMock = vi.fn(async (input: URL | string, init?: RequestInit) => {
    switch (String(input)) {
      case `${issuer}/.well-known/openid-configuration`:
        return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, response_types_supported: ["code"],
          subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
          token_endpoint_auth_methods_supported: ["client_secret_post"], code_challenge_methods_supported: ["S256"] });
      case `${issuer}/keys`: return Response.json({ keys: [jwk] });
      case `${issuer}/token`: {
        const data = new URLSearchParams(String(init?.body));
        expect(data.get("client_secret")).toBe("secret-fixture");
        expect(data.get("redirect_uri")).toBe(`${studio}/api/auth/google/callback`);
        expect(createHash("sha256").update(data.get("code_verifier")!).digest("base64url"))
          .toBe(authUrl.searchParams.get("code_challenge"));
        return Response.json({ token_type: "Bearer", access_token: "fixture-google-access", refresh_token: "fixture-google-refresh",
          id_token: signedJwt(claims(authUrl.searchParams.get("nonce")!)) });
      }
      default: throw new Error("Unexpected provider URL in test");
    }
  });
  vi.stubGlobal("fetch", fetchMock);
});

function startRequest(intent: "login" | "link" = "login", password?: string, workbench = false) {
  return new Request(`${studio}/api/auth/google/start`, {
    method: "POST", headers: { Origin: studio, "X-Studio-Request": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ intent, password, workbench }),
  });
}

async function startFlow(intent: "login" | "link" = "login", password?: string, workbench = false) {
  const response = await start(startRequest(intent, password, workbench));
  expect(response.status).toBe(200);
  authUrl = new URL((await response.json()).url);
  return authUrl;
}

function finishFlow(values: Record<string, string> = {}) {
  const params = new URLSearchParams({ state: authUrl.searchParams.get("state")!, code: "fixture-code", ...values });
  return callback(new Request(`${studio}/api/auth/google/callback?${params}`));
}

test("creates a Google-only account and a studio session using only an authenticated provider subject", async () => {
  await startFlow();
  expect(authUrl.searchParams.get("scope")).toBe("openid email profile");
  expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authUrl.searchParams.has("code_verifier")).toBe(false);
  expect(mock.jar.set).toHaveBeenCalledWith("studio-google", expect.any(String),
    expect.objectContaining({ httpOnly: true, sameSite: "lax", maxAge: 600 }));
  const response = await finishFlow();
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(`${studio}/`);
  expect(mock.db.user.create).toHaveBeenCalledWith(expect.objectContaining({
    data: { email: account.email, name: account.name, googleSubject: "stable-provider-id", emailVerifiedAt: expect.any(Date) },
  }));
  const session = cookie.get("studio-session");
  expect(session).toBeTruthy();
  expect(mock.db.session.create).toHaveBeenCalledWith(expect.objectContaining({
    data: { userId: account.id, tokenHash: hashOpaqueToken(session), expiresAt: expect.any(Date) },
  }));
  expect(JSON.stringify(mock.db.session.create.mock.calls)).not.toContain("fixture-google-access");
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/login?google=failed`);
  expect(mock.db.session.create).toHaveBeenCalledTimes(1);
});

test("signs in an existing provider subject even when Google reports a different email", async () => {
  mock.db.user.findUnique.mockResolvedValueOnce(account);
  claimsOverride = { email: "different@gmail.com" };
  await startFlow();
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/`);
  expect(mock.db.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { googleSubject: "stable-provider-id" } }));
  expect(mock.db.user.create).not.toHaveBeenCalled();
  expect(mock.db.user.update).not.toHaveBeenCalled();
});

test("does not link an unverified password account even when the signed address matches", async () => {
  mock.db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: account.id, emailVerifiedAt: null });
  await startFlow();
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/login?google=existing`);
  expect(mock.db.user.create).not.toHaveBeenCalled();
  expect(mock.db.user.updateMany).not.toHaveBeenCalled();
  expect(mock.db.session.create).not.toHaveBeenCalled();
});

test("links an authoritative, verified match to the existing account and audits the link", async () => {
  mock.db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...account, googleSubject: null });
  mock.db.user.updateMany.mockResolvedValue({ count: 1 });
  await startFlow();
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/`);
  expect(mock.db.user.updateMany).toHaveBeenCalledWith({ where: { id: account.id, email: account.email,
    emailVerifiedAt: { not: null }, passwordHash: { not: null }, googleSubject: null }, data: { googleSubject: "stable-provider-id" } });
  expect(mock.db.googleLinkEvent.create).toHaveBeenCalledWith({ data: { userId: account.id, method: "automatic" } });
  expect(mock.db.session.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userId: account.id }) }));
  expect(mock.db.user.create).not.toHaveBeenCalled();
});

test.each(["third-party email", "different subject"])("requires proof or rejects ambiguous Google links (%s)", async (scenario) => {
  if (scenario === "third-party email") claimsOverride = { email: "someone@example.test" };
  mock.db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...account, email: claimsOverride.email ?? account.email,
    googleSubject: scenario === "different subject" ? "different-google-subject" : null });
  await startFlow();
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/login?google=existing`);
  expect(mock.db.user.updateMany).not.toHaveBeenCalled();
  expect(mock.db.session.create).not.toHaveBeenCalled();
});

test("a concurrent same-subject link creates only one audit event", async () => {
  mock.db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...account, googleSubject: null }).mockResolvedValueOnce({ id: account.id });
  mock.db.user.updateMany.mockResolvedValue({ count: 0 });
  await startFlow();
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/`);
  expect(mock.db.user.findUnique).toHaveBeenLastCalledWith({ where: { id: account.id, googleSubject: "stable-provider-id" }, select: { id: true } });
  expect(mock.db.googleLinkEvent.create).not.toHaveBeenCalled();
});

test("requires a verified active session, the password and the same verified address to link Google", async () => {
  const token = newOpaqueToken();
  cookie.set("studio-session", token);
  mock.db.session.findUnique.mockResolvedValue({ user: { ...account, emailVerifiedAt: null } });
  expect((await start(startRequest("link", "correct password"))).status).toBe(403);
  mock.db.session.findUnique.mockResolvedValue({ user: account });
  mock.db.user.findUnique.mockResolvedValue({ passwordHash: "fixture", emailVerifiedAt: new Date(), googleSubject: null });
  expect((await start(startRequest("link", "wrong password"))).status).toBe(401);
  await startFlow("link", "correct password");
  mock.db.session.findUnique.mockResolvedValue({ id: "same-session" });
  mock.db.user.updateMany.mockResolvedValue({ count: 1 });
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/account?google=linked`);
  expect(mock.db.session.findUnique).toHaveBeenCalledWith(expect.objectContaining({
    where: { tokenHash: hashOpaqueToken(token), userId: account.id, expiresAt: { gt: expect.any(Date) } },
  }));
  expect(mock.db.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: account.id, email: account.email, emailVerifiedAt: { not: null }, googleSubject: null }),
    data: { googleSubject: "stable-provider-id" },
  }));
});

test("rejects bad state, handles cancellation and keeps provider errors out of the response", async () => {
  await startFlow();
  expect((await finishFlow({ state: "wrong" })).headers.get("Location")).toBe(`${studio}/login?google=failed`);
  expect((await finishFlow({ error: "access_denied", error_description: "provider-private" })).headers.get("Location")).toBe(
    `${studio}/login?google=cancelled`,
  );
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/token"))).toHaveLength(0);
});

test.each(["signature", "nonce", "issuer", "audience", "expiry"] as const)("rejects a signed response with incorrect %s", async (kind) => {
  if (kind === "signature") wrongSignature = true;
  if (kind === "nonce") claimsOverride.nonce = "wrong";
  if (kind === "issuer") claimsOverride.iss = "https://other.example.test";
  if (kind === "audience") claimsOverride.aud = "different-client";
  if (kind === "expiry") claimsOverride.exp = Math.floor(Date.now() / 1000) - 600;
  await startFlow();
  const response = await finishFlow();
  expect(response.headers.get("Location")).toBe(`${studio}/login?google=failed`);
  expect(mock.db.session.create).not.toHaveBeenCalled();
});

test("requires additional verification for non-hosted third-party Google emails", () => {
  const sample = { ...claims("nonce"), email: "name@example.test" };
  expect(googleIdentity(sample, clientId, "nonce")).toMatchObject({ verified: false });
  expect(googleIdentity({ ...sample, hd: "example.test" }, clientId, "nonce")).toMatchObject({ verified: true });
  expect(googleIdentity({ ...sample, email_verified: false }, clientId, "nonce")).toBeNull();
});

test("returns a verified Google sign-in to the primary application when requested", async () => {
  await startFlow("login", undefined, true);
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/`);
});

test("returns password-confirmed account linking to the primary application", async () => {
  const token = newOpaqueToken();
  cookie.set("studio-session", token);
  mock.db.session.findUnique.mockResolvedValue({ user: account });
  mock.db.user.findUnique.mockResolvedValue({ passwordHash: "fixture", emailVerifiedAt: new Date(), googleSubject: null });
  await startFlow("link", "correct password", true);
  mock.db.session.findUnique.mockResolvedValue({ id: "same-session" });
  mock.db.user.updateMany.mockResolvedValue({ count: 1 });
  expect((await finishFlow()).headers.get("Location")).toBe(`${studio}/?view=account&google=linked`);
});
