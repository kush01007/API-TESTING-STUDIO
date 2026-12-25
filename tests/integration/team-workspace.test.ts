/** Purpose: Verifies collaboration routes, invitation transitions and tenant policies with mocked persistence. */

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as teams from "@/app/api/workspace/teams/route";
import * as members from "@/app/api/workspace/members/route";
import * as invites from "@/app/api/workspace/invitations/route";
import * as context from "@/app/api/workspace/invitation-context/route";
import * as projects from "@/app/api/workspace/projects/route";
import * as activity from "@/app/api/workspace/activity/route";
import { POST as sendRequest } from "@/app/api/playground/request/route";
import { POST as runTests } from "@/app/api/playground/tests/run/route";
import { POST as runWorkflow } from "@/app/api/playground/workflows/run/route";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";

const { db, account, sendEmail, jar } = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(), $transaction: vi.fn(),
    project: { findMany: vi.fn(), create: vi.fn() },
    user: { findUnique: vi.fn() },
    workspace: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    workspaceMember: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    workspaceInvitation: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    workspaceActivity: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
  }, account: vi.fn(), sendEmail: vi.fn(), jar: { get: vi.fn(), set: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("@/lib/auth", () => ({ currentUser: account }));
vi.mock("@/lib/db", () => ({ workspaceDb: () => db }));
vi.mock("@/lib/email/brevo", () => ({ emailDeliveryConfigured: () => true, sendTransactionalEmail: sendEmail }));

const origin = "http://localhost:3000";
const workspaceId = "50550505-0505-4505-8505-505050505050";
const inviteId = "80550505-0505-4505-8505-505050505050";
const owner = { id: "10550505-0505-4505-8505-505050505050", email: "owner@example.test", emailVerified: true };
const guest = { id: "20550505-0505-4505-8505-505050505050", email: "guest@example.test", emailVerified: true };
const team = { id: workspaceId, name: "API <team>", type: "TEAM" };
const token = newOpaqueToken();
const invite = { id: inviteId, workspaceId, email: guest.email, role: "EDITOR", status: "PENDING", sentAt: new Date(0),
  expiresAt: new Date(Date.now() + 3600_000), tokenHash: hashOpaqueToken(token) };

function req(method: string, body?: object, search = "", selected?: string) {
  return new Request(`${origin}/api/test${search}`, { method, headers: {
    Origin: origin, "X-Studio-Request": "1", "Content-Type": "application/json", ...(selected && { "X-Studio-Workspace": selected }),
  }, body: body && JSON.stringify(body) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "configured-for-mocks");
  vi.stubEnv("APP_URL", origin);
  vi.stubGlobal("studioAuthLimit", undefined);
  account.mockResolvedValue(owner);
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.$queryRaw.mockResolvedValue([{ id: workspaceId }]);
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: team, role: "OWNER" });
  sendEmail.mockResolvedValue(true);
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test("creates a team with one owner and safe activity, and lists workspaces by membership", async () => {
  db.workspace.create.mockResolvedValue(team);
  const created = await teams.POST(req("POST", { name: team.name, userId: guest.id, role: "VIEWER" }));
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({ ...team, role: "OWNER" });
  expect(db.workspace.create).toHaveBeenCalledWith(expect.objectContaining({ data: { name: team.name, type: "TEAM", members: { create: { userId: owner.id, role: "OWNER" } } } }));
  expect(db.workspaceActivity.create).toHaveBeenCalledWith({ data: { workspaceId, actorId: owner.id, action: "created", resourceType: "workspace", resourceId: workspaceId } });
  db.workspaceMember.findMany.mockResolvedValue([{ workspace: team, role: "OWNER" }]);
  expect(await (await teams.GET(req("GET"))).json()).toEqual({ workspaces: [{ ...team, role: "OWNER" }] });
  expect(db.workspaceMember.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: owner.id }) }));
});

test("binds additional private workspaces to the creator and rejects another account even with a forged owner membership", async () => {
  const privateWorkspace = { ...team, type: "PRIVATE", privateOwnerId: owner.id };
  db.workspace.create.mockResolvedValue(privateWorkspace);
  expect((await teams.POST(req("POST", { name: "My private workspace", description: "Personal projects", type: "PRIVATE" }))).status).toBe(201);
  expect(db.workspace.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ privateOwnerId: owner.id, type: "PRIVATE" }) }));
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: privateWorkspace, role: "OWNER" });
  expect((await invites.POST(req("POST", { workspaceId, email: guest.email, role: "EDITOR" }))).status).toBe(403);
  account.mockResolvedValue(guest);
  expect((await projects.GET(req("GET", undefined, "", workspaceId))).status).toBe(404);
  expect((await teams.DELETE(req("DELETE", { workspaceId }))).status).toBe(404);
});

test("issues an owner-authorized fragment link without sending email and distinguishes revoked and expired invitations", async () => {
  db.workspaceInvitation.create.mockResolvedValue(invite);
  const result = await invites.POST(req("POST", { workspaceId, role: "EDITOR", email: guest.email, linkOnly: true }));
  const link = new URL((await result.json()).link);
  const raw = new URLSearchParams(link.hash.slice(1)).get("token");
  expect(db.workspaceInvitation.create.mock.calls[0][0].data.tokenHash).toBe(hashOpaqueToken(raw));
  expect(sendEmail).not.toHaveBeenCalled();
  account.mockResolvedValue(guest);
  jar.get.mockReturnValue({ value: token });
  for (const [status, reason] of [["CANCELLED", "revoked"], ["ACCEPTED", "already accepted"], ["PENDING", "expired"]]) {
    db.workspaceInvitation.findUnique.mockResolvedValue({ ...invite, status, expiresAt: new Date(0), workspace: team });
    const response = await context.GET(req("GET"));
    expect(response.status).toBe(410);
    expect((await response.json()).message).toContain(reason);
  }
});

test("permits editor resource writes but restricts team administration and rejects non-members", async () => {
  account.mockResolvedValue(guest);
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: team, role: "EDITOR" });
  db.project.create.mockResolvedValue({ id: inviteId });
  expect((await projects.POST(req("POST", { name: "Shared project" }, "", workspaceId))).status).toBe(201);
  expect(db.project.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ workspaceId }) }));
  expect((await teams.PATCH(req("PATCH", { workspaceId, name: "Other name" }))).status).toBe(403);
  expect((await members.PATCH(req("PATCH", { workspaceId, memberId: guest.id, role: "EDITOR" }))).status).toBe(403);
  db.workspaceMember.findUnique.mockResolvedValue(null);
  expect((await projects.GET(req("GET", undefined, "", workspaceId))).status).toBe(404);
  expect(db.project.findMany).not.toHaveBeenCalled();
});

test("lets a viewer browse without editing or executing, including direct sandbox requests", async () => {
  account.mockResolvedValue(guest);
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: team, role: "VIEWER" });
  db.project.findMany.mockResolvedValue([]);
  const fetch = vi.fn().mockResolvedValue(Response.json({ accepted: true }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  expect((await projects.GET(req("GET", undefined, "", workspaceId))).status).toBe(200);
  expect((await projects.POST(req("POST", { name: "Write denied" }, "", workspaceId))).status).toBe(403);
  const input = { method: "POST", url: "http://127.0.0.1:4000/api/register" };
  expect((await sendRequest(req("POST", input, "", workspaceId))).status).toBe(403);
  expect((await runTests(req("POST", {}, "", workspaceId))).status).toBe(403);
  expect((await runWorkflow(req("POST", {}, "", workspaceId))).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  expect((await sendRequest(req("POST", input))).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("protects the owner, allows role changes and leaving, and restricts deletion to teams", async () => {
  expect((await members.PATCH(req("PATCH", { workspaceId, memberId: owner.id, role: "VIEWER" }))).status).toBe(403);
  expect((await members.DELETE(req("DELETE", { workspaceId, memberId: owner.id }))).status).toBe(403);
  expect((await members.DELETE(req("DELETE", { workspaceId }))).status).toBe(403);
  expect((await members.PATCH(req("PATCH", { workspaceId, memberId: guest.id, role: "OWNER" }))).status).toBe(400);
  expect((await members.PATCH(req("PATCH", { workspaceId, memberId: guest.id, role: "VIEWER" }))).status).toBe(200);
  expect(db.workspaceMember.update).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId_userId: { workspaceId, userId: guest.id }, role: { not: "OWNER" } }, data: { role: "VIEWER" } }));
  expect((await members.DELETE(req("DELETE", { workspaceId, memberId: guest.id }))).status).toBe(200);
  expect(db.workspaceMember.delete).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId_userId: { workspaceId, userId: guest.id }, role: { not: "OWNER" } } }));
  account.mockResolvedValue(guest);
  db.workspaceMember.findUnique.mockResolvedValue(null);
  expect((await projects.GET(req("GET", undefined, "", workspaceId))).status).toBe(404);
  expect((await sendRequest(req("POST", {}, "", workspaceId))).status).toBe(404);
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: team, role: "VIEWER" });
  expect((await members.DELETE(req("DELETE", { workspaceId }))).status).toBe(200);
  account.mockResolvedValue(owner);
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: { ...team, id: owner.id, type: "PERSONAL" }, role: "OWNER" });
  expect((await teams.DELETE(req("DELETE", { workspaceId: owner.id }))).status).toBe(403);
  expect(db.workspace.delete).not.toHaveBeenCalled();
  db.workspaceMember.findUnique.mockResolvedValue({ workspace: team, role: "OWNER" });
  db.workspace.delete.mockResolvedValue({ id: workspaceId });
  expect((await teams.DELETE(req("DELETE", { workspaceId }))).status).toBe(200);
  expect(db.workspace.delete).toHaveBeenCalledWith({ where: { id: workspaceId, type: "TEAM" }, select: { id: true } });
});

test("stores only a token hash, uses the trusted origin and prevents duplicate invitations", async () => {
  db.workspaceInvitation.create.mockImplementation(async ({ data }) => ({ id: inviteId, email: data.email, role: data.role, sentAt: data.sentAt, expiresAt: data.expiresAt }));
  const response = await invites.POST(req("POST", { workspaceId, email: " GUEST@EXAMPLE.TEST ", role: "EDITOR" }));
  expect(response.status).toBe(201);
  const data = db.workspaceInvitation.create.mock.calls[0][0].data;
  const [recipient, message] = sendEmail.mock.calls[0];
  const link = new URL(message.textContent.match(/http\S+/)[0]);
  const rawToken = new URLSearchParams(link.hash.slice(1)).get("token");
  expect(recipient.email).toBe(guest.email);
  expect(link.origin).toBe(origin);
  expect(link.pathname).toBe("/invitations/accept");
  expect(data.tokenHash).toBe(hashOpaqueToken(rawToken));
  expect(message.htmlContent).toContain("API &lt;team&gt;");
  expect(data.expiresAt.getTime() - data.sentAt.getTime()).toBe(7 * 24 * 60 * 60_000);
  expect(await response.json()).toMatchObject({ acceptedByProvider: true, invitation: { email: guest.email } });
  expect(JSON.stringify(db.workspaceActivity.create.mock.calls)).not.toContain(data.tokenHash);
  db.workspaceInvitation.findFirst.mockResolvedValue(invite);
  expect((await invites.POST(req("POST", { workspaceId, email: guest.email, role: "EDITOR" }))).status).toBe(409);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

test("rotates a pending invitation token, distinguishes submission failure, and cancels a scoped invitation", async () => {
  db.workspaceInvitation.findUnique.mockResolvedValue(invite);
  db.workspaceInvitation.update.mockImplementation(async ({ data }) => ({ id: inviteId, email: guest.email, role: "EDITOR", expiresAt: data.expiresAt }));
  sendEmail.mockResolvedValue(false);
  const response = await invites.PATCH(req("PATCH", { workspaceId, invitationId: inviteId }));
  expect(await response.json()).toMatchObject({ acceptedByProvider: false });
  expect(db.workspaceInvitation.update.mock.calls[0][0].data.tokenHash).not.toBe(invite.tokenHash);
  expect((await invites.DELETE(req("DELETE", { workspaceId, invitationId: inviteId }))).status).toBe(200);
  expect(db.workspaceInvitation.update).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: inviteId, workspaceId, status: "PENDING" },
    data: { status: "CANCELLED", resolvedAt: expect.any(Date) } }));
});

test("stages a fragment token before login and requires explicit verified acceptance", async () => {
  expect((await context.POST(req("POST", { token }))).status).toBe(200);
  expect(jar.set).toHaveBeenCalledWith("studio-invitation", token, expect.objectContaining({ httpOnly: true, sameSite: "lax" }));
  jar.get.mockReturnValue({ value: token });
  account.mockResolvedValue(null);
  expect((await context.PATCH(req("PATCH"))).status).toBe(401);
  account.mockResolvedValue({ ...guest, emailVerified: false });
  expect((await context.PATCH(req("PATCH"))).status).toBe(403);
  account.mockResolvedValue(guest);
  db.workspaceInvitation.findUnique.mockResolvedValue({ ...invite, workspace: team });
  db.workspaceMember.findUnique.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ ...guest, emailVerifiedAt: new Date() });
  expect(await (await context.GET(req("GET"))).json()).toEqual({ workspaceName: team.name, role: "EDITOR" });
  expect(db.workspaceMember.create).not.toHaveBeenCalled();
  expect((await context.PATCH(req("PATCH"))).status).toBe(200);
  expect(db.workspaceMember.create).toHaveBeenCalledWith({ data: { workspaceId, userId: guest.id, role: "EDITOR" } });
  expect(db.workspaceInvitation.update).toHaveBeenCalledWith({ where: { id: inviteId }, data: { status: "ACCEPTED", resolvedAt: expect.any(Date) } });
  expect(jar.set).toHaveBeenLastCalledWith("studio-invitation", "", expect.objectContaining({ maxAge: 0 }));
  db.workspaceInvitation.findUnique.mockResolvedValue(null);
  expect((await context.PATCH(req("PATCH"))).status).toBe(410);
  expect(db.workspaceMember.create).toHaveBeenCalledTimes(1);
});

test("rejects mismatched and concurrently unverified recipients, non-live tokens, and existing members", async () => {
  account.mockResolvedValue(guest);
  jar.get.mockReturnValue({ value: token });
  db.workspaceInvitation.findUnique.mockResolvedValue(invite);
  db.user.findUnique.mockResolvedValue({ ...guest, email: owner.email, emailVerifiedAt: new Date() });
  expect((await context.PATCH(req("PATCH"))).status).toBe(403);
  db.user.findUnique.mockResolvedValue({ ...guest, emailVerifiedAt: null });
  expect((await context.PATCH(req("PATCH"))).status).toBe(403);
  db.user.findUnique.mockResolvedValue({ ...guest, emailVerifiedAt: new Date() });
  expect((await context.PATCH(req("PATCH"))).status).toBe(409);
  db.workspaceInvitation.findUnique.mockResolvedValueOnce({ workspaceId }).mockResolvedValueOnce(null);
  expect((await context.PATCH(req("PATCH"))).status).toBe(410);
  expect(db.workspaceInvitation.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({ where: {
    tokenHash: invite.tokenHash, workspaceId, status: "PENDING", expiresAt: { gt: expect.any(Date) }, workspace: { type: "TEAM" },
  } }));
  expect(db.workspaceMember.create).not.toHaveBeenCalled();
});

test("scopes activity cursors to a workspace and caps each page", async () => {
  db.workspaceActivity.findUnique.mockResolvedValue(null);
  expect((await activity.GET(req("GET", undefined, `?workspaceId=${workspaceId}&after=${inviteId}`))).status).toBe(404);
  expect(db.workspaceActivity.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId, id: inviteId } }));
  db.workspaceActivity.findMany.mockResolvedValue(Array.from({ length: 26 }, (_, i) => ({ id: `${i}` })));
  const page = await (await activity.GET(req("GET", undefined, `?workspaceId=${workspaceId}`))).json();
  expect(page.items).toHaveLength(25);
  expect(page.next).toBe("24");
  expect(db.workspaceActivity.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId }, take: 26 }));
});

test("backfills owned projects before removing the legacy owner field and preserves unassigned projects", () => {
  const sql = readFileSync(new URL("../../prisma/migrations/20261211000000_collaborative_workspaces/migration.sql", import.meta.url), "utf8");
  expect(sql).toMatch(/UPDATE "Project" SET "workspaceId" = "ownerId" WHERE "ownerId" IS NOT NULL;[\s\S]*DROP COLUMN "ownerId"/);
  expect(sql).toMatch(/CREATE UNIQUE INDEX "WorkspaceMember_single_owner".*WHERE "role" = 'OWNER'/);
  expect(sql).toMatch(/CREATE UNIQUE INDEX "WorkspaceInvitation_one_pending_address".*WHERE "status" = 'PENDING'/);
  expect(sql).not.toMatch(/DELETE FROM|DROP TABLE|TRUNCATE/i);
});
