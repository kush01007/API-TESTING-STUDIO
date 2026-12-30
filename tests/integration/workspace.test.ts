/** Purpose: Exercises actual workspace route handlers with mocked Prisma delegates and no database connection. */

import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import * as projects from "@/app/api/workspace/projects/route";
import * as collections from "@/app/api/workspace/collections/route";
import * as requests from "@/app/api/workspace/requests/route";

const db = vi.hoisted(() => ({
  project: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  collection: { create: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
  savedRequest: { create: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), delete: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
  workspaceActivity: { create: vi.fn(), findMany: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ workspaceDb: () => db }));

const account = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ currentUser: account }));

const ownerId = "1a58b41f-ae92-4eed-9521-cace5eee4a10";
const projectId = "9d58b41f-ae92-4eed-9521-cace5eee4a10";
const collectionId = "9d58b41f-ae92-4eed-9521-cace5eee4a11";
const requestId = "9d58b41f-ae92-4eed-9521-cace5eee4a12";
const scope = { projectId, collectionId, requestId };
const projectScope = { id: projectId, workspaceId: ownerId };
const collectionScope = { id: collectionId, projectId, project: projectScope };
const requestScope = { id: requestId, projectId, collectionId, project: projectScope, collection: collectionScope };
const updatedAt = new Date("2026-12-12T16:00:00.000Z");
const draft = { method: "POST", url: "http://127.0.0.1:4000/api/register", timeoutMs: 5200,
  config: { headers: [], queries: [], auth: { type: "bearer", value: "test-only-credential" }, body: { email: "test@example.test", password: "fixture-password" } } };

function req(method: string, data?: object, search = "", host = "http://localhost:3000", origin?: string) {
  return new Request(host + "/api/workspace/check" + search, { method,
    headers: { ...(data && { "Content-Type": "application/json" }), ...(data && { "X-Studio-Request": "1", origin: origin ?? host }) },
    body: data && JSON.stringify(data),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  account.mockResolvedValue({ id: ownerId, emailVerified: true });
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "configured-for-mocks");
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.$queryRaw.mockResolvedValue([{ id: ownerId }]);
  db.workspaceActivity.findMany.mockResolvedValue([]);
  db.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER", workspace: { id: ownerId, type: "PERSONAL", name: "Personal workspace" } });
});

test("restores a bounded, ordered set of saved tabs with one workspace-scoped lookup", async () => {
  const ids = [requestId, collectionId];
  db.savedRequest.findMany.mockResolvedValue(ids.slice().reverse().map((id) => ({ id, name: "Saved", updatedAt, method: null, collectionId: null })));
  const query = "?lookup=tabs&projectId=" + projectId + ids.map((id) => "&requestId=" + id).join("");
  const response = await requests.GET(req("GET", undefined, query));
  expect(response.status).toBe(200);
  expect((await response.json()).requests.map(({ id }: { id: string }) => id)).toEqual(ids);
  expect(db.savedRequest.findMany).toHaveBeenCalledWith({ where: { projectId, project: { workspaceId: ownerId }, id: { in: ids } } });
  expect((await requests.GET(req("GET", undefined, query.repeat(1) + ("&requestId=" + requestId).repeat(50)))).status).toBe(400);
  expect(db.savedRequest.findMany).toHaveBeenCalledTimes(1);
});

test("requires opt-in, a trusted deployment origin and a configured database", async () => {
  vi.stubEnv("NODE_ENV", "production");
  expect((await projects.GET(req("GET"))).status).toBe(403);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "false");
  expect((await projects.GET(req("GET"))).status).toBe(404);
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "");
  expect((await projects.GET(req("GET"))).status).toBe(503);
  expect(db.project.findMany).not.toHaveBeenCalled();
});

test("rejects unauthenticated reads and writes before accessing workspace data", async () => {
  account.mockResolvedValue(null);
  expect((await projects.GET(req("GET"))).status).toBe(401);
  expect((await projects.POST(req("POST", { name: "Fixture" }))).status).toBe(401);
  expect((await collections.DELETE(req("DELETE", scope))).status).toBe(401);
  expect((await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)))).status).toBe(401);
  expect(db.project.findMany).not.toHaveBeenCalled();
  expect(db.project.create).not.toHaveBeenCalled();
  expect(db.collection.delete).not.toHaveBeenCalled();
  expect(db.savedRequest.findUniqueOrThrow).not.toHaveBeenCalled();
});

test("restricts workspace access until the signed-in address is verified", async () => {
  account.mockResolvedValue({ id: ownerId, emailVerified: false });
  expect((await projects.GET(req("GET"))).status).toBe(403);
  expect((await projects.POST(req("POST", { name: "Fixture" }))).status).toBe(403);
  expect(db.project.findMany).not.toHaveBeenCalled();
  expect(db.project.create).not.toHaveBeenCalled();
});

test("rejects missing CSRF marker before resolving the user", async () => {
  const missingMarker = new Request("http://localhost:3000/api/workspace/projects", {
    method: "POST", headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Fixture" }),
  });
  expect((await projects.POST(missingMarker)).status).toBe(403);
  expect(account).not.toHaveBeenCalled();
  expect(db.project.create).not.toHaveBeenCalled();
});

test("rejects a workbench left open under an earlier account before reading or writing workspace data", async () => {
  for (const method of ["GET", "POST"]) {
    const request = req(method, method === "POST" ? { name: "Fixture" } : undefined);
    request.headers.set("x-studio-account", projectId);
    expect((await projects[method as "GET" | "POST"](request)).status).toBe(401);
  }
  expect(db.$transaction).not.toHaveBeenCalled();
});

test("rejects ownerless and another account's projects and all nested operations", async () => {
  const foreign = { ...projectScope, workspaceId: "other-workspace" };
  const forbidden = ({ where }: { where: { workspaceId: string } }) => {
    expect(where).not.toEqual(foreign);
    expect(where.workspaceId).toBe(ownerId);
    throw { code: "P2025" };
  };
  db.project.update.mockImplementation(forbidden);
  db.project.delete.mockImplementation(forbidden);
  db.collection.create.mockImplementation(({ data }) => forbidden({ where: data.project.connect }));
  db.collection.update.mockImplementation(({ where }) => forbidden({ where: where.project }));
  db.collection.delete.mockImplementation(({ where }) => forbidden({ where: where.project }));
  db.savedRequest.findUniqueOrThrow.mockImplementation(({ where }) => forbidden({ where: where.collection.project }));
  db.savedRequest.update.mockImplementation(({ where }) => forbidden({ where: where.collection.project }));
  db.savedRequest.delete.mockImplementation(({ where }) => forbidden({ where: where.collection.project }));
  db.savedRequest.create.mockImplementation(({ data }) => forbidden({ where: data.collection.connect.project }));
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.project.findMany.mockImplementation(async ({ where }) => {
    const rows = [{ ...foreign }, { ...projectScope, workspaceId: null }];
    return rows.filter((row) => row.workspaceId === where.workspaceId);
  });

  expect(await (await projects.GET(req("GET"))).json()).toEqual({ projects: [] });
  const patch = req("PATCH", { ...scope, name: "Fixture", draft, revision: updatedAt.toISOString() });
  const search = "?" + new URLSearchParams(scope);
  for (const response of await Promise.all([
    projects.PATCH(req("PATCH", { ...scope, name: "Fixture" })),
    projects.DELETE(req("DELETE", scope)),
    collections.POST(req("POST", { ...scope, name: "Fixture" })),
    collections.PATCH(req("PATCH", { ...scope, name: "Fixture" })),
    collections.DELETE(req("DELETE", scope)),
    requests.GET(req("GET", undefined, search)), requests.PATCH(patch), requests.DELETE(req("DELETE", scope)),
    requests.POST(req("POST", { ...scope, name: "Fixture", draft })),
    requests.POST(req("POST", { ...scope, sourceId: requestId })),
  ])) expect(response.status).toBe(404);
  expect(db.savedRequest.create).toHaveBeenCalledTimes(1);
});

test("rejects non-loopback and cross-origin requests before touching Prisma", async () => {
  expect((await projects.GET(req("GET", undefined, "", "http://example.invalid"))).status).toBe(403);
  expect((await projects.POST(req("POST", { name: "Fixture" }, "", undefined, "http://example.invalid"))).status).toBe(403);
  expect(db.project.findMany).not.toHaveBeenCalled();
  expect(db.project.create).not.toHaveBeenCalled();
});

test("uses the browser's loopback host when Next constructs the URL from its listening address", async () => {
  db.project.findMany.mockResolvedValue([]);
  const response = await projects.GET(new Request("http://127.0.0.1:3000/api/workspace/projects", {
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
  }));
  expect(response.status).toBe(200);
  expect(db.project.findMany).toHaveBeenCalledTimes(1);
});

test("lists, creates, edits and deletes projects with authenticated ownership predicates", async () => {
  db.project.findMany.mockResolvedValue([{ id: projectId, name: "Fixture", description: "", requests: [], collections: [] }]);
  db.project.create.mockResolvedValue({ id: projectId });
  db.project.update.mockResolvedValue({ id: projectId });
  db.project.delete.mockResolvedValue({ id: projectId });
  expect(await (await projects.GET(req("GET"))).json()).toMatchObject({ projects: [{ id: projectId }] });
  expect(db.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: ownerId } }));
  expect((await projects.POST(req("POST", { name: " Fixture ", ownerId: "ignored-client-owner" }))).status).toBe(201);
  expect(db.project.create).toHaveBeenCalledWith(expect.objectContaining({ data: { name: "Fixture", description: "", workspaceId: ownerId } }));
  expect((await projects.PATCH(req("PATCH", { projectId, name: "Updated", description: "Description" }))).status).toBe(200);
  expect(db.project.update).toHaveBeenCalledWith(expect.objectContaining({ where: projectScope, data: { name: "Updated", description: "Description" } }));
  expect((await projects.DELETE(req("DELETE", { projectId }))).status).toBe(200);
  expect(db.project.delete).toHaveBeenCalledWith(expect.objectContaining({ where: projectScope }));
});

test("creates projects without a resource ID and requires one to edit in the selected personal workspace", async () => {
  const inPersonalWorkspace = (method: string, body: object) => {
    const request = req(method, body);
    request.headers.set("x-studio-workspace", ownerId);
    return request;
  };
  const fields = { name: "Project", description: "Entered description" };
  const rejected = await projects.PATCH(inPersonalWorkspace("PATCH", fields));
  expect(rejected.status).toBe(400);
  expect(await rejected.json()).toEqual({ message: "Provide a valid workspace resource ID." });
  expect(db.project.update).not.toHaveBeenCalled();

  db.project.create.mockResolvedValue({ id: projectId });
  db.project.update.mockResolvedValue({ id: projectId });
  expect((await projects.POST(inPersonalWorkspace("POST", fields))).status).toBe(201);
  expect(db.project.create).toHaveBeenCalledWith({ data: { ...fields, workspaceId: ownerId }, select: { id: true } });
  expect((await projects.PATCH(inPersonalWorkspace("PATCH", { ...fields, projectId }))).status).toBe(200);
  expect(db.project.update).toHaveBeenCalledWith({ where: projectScope, data: fields, select: { id: true } });
});

test("requires valid input and hides database adapter details", async () => {
  expect((await projects.POST(req("POST", { name: "" }))).status).toBe(400);
  expect((await collections.POST(req("POST", { name: "Fixture", projectId: "bad-id" }))).status).toBe(400);
  expect(db.project.create).not.toHaveBeenCalled();
  expect(db.collection.create).not.toHaveBeenCalled();
  db.project.findMany.mockRejectedValue(new Error("raw driver detail"));
  const response = await projects.GET(req("GET"));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("raw driver detail");
});

test("uses project scope for collection creation, rename, and deletion", async () => {
  db.collection.create.mockResolvedValue({ id: collectionId });
  db.collection.update.mockResolvedValue({ id: collectionId });
  db.collection.delete.mockResolvedValue({ id: collectionId });
  expect((await collections.POST(req("POST", { projectId, name: "Local collection" }))).status).toBe(201);
  expect(db.collection.create).toHaveBeenCalledWith(expect.objectContaining({ data: { name: "Local collection", project: { connect: projectScope } } }));
  expect((await collections.PATCH(req("PATCH", { projectId, collectionId, name: "Renamed" }))).status).toBe(200);
  expect(db.collection.update).toHaveBeenCalledWith(expect.objectContaining({ where: collectionScope }));
  expect((await collections.DELETE(req("DELETE", { projectId, collectionId }))).status).toBe(200);
  expect(db.collection.delete).toHaveBeenCalledWith(expect.objectContaining({ where: collectionScope }));
});

test("creates nested folders with same-project parent checks and blocks folder cycles", async () => {
  const childId = "9d58b41f-ae92-4eed-9521-cace5eee4a13";
  db.collection.findUniqueOrThrow.mockResolvedValue({ id: collectionId });
  db.collection.create.mockResolvedValue({ id: childId, parentCollectionId: collectionId });
  const created = await collections.POST(req("POST", { projectId, parentCollectionId: collectionId, name: "Nested" }));
  expect(created.status).toBe(201);
  expect(db.collection.findUniqueOrThrow).toHaveBeenLastCalledWith({ where: collectionScope, select: { id: true } });
  expect(db.collection.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    project: { connect: projectScope }, parent: { connect: { id_projectId: { id: collectionId, projectId } } },
  }) }));

  db.collection.findMany.mockResolvedValue([{ id: collectionId, parentCollectionId: null }, { id: childId, parentCollectionId: collectionId }]);
  const cycle = await collections.PATCH(req("PATCH", { projectId, collectionId, parentCollectionId: childId, name: "Root" }));
  expect(cycle.status).toBe(400);
  expect(db.collection.update).not.toHaveBeenCalled();
});

test("rejects a cross-project folder parent before attempting a reparent", async () => {
  db.collection.findUniqueOrThrow.mockImplementation(({ where }) => where.id === requestId
    ? Promise.reject({ code: "P2025" }) : Promise.resolve({ id: collectionId, parentCollectionId: null }));
  const response = await collections.PATCH(req("PATCH", { projectId, collectionId, parentCollectionId: requestId, name: "Moved" }));
  expect(response.status).toBe(404);
  expect(db.collection.findUniqueOrThrow).toHaveBeenLastCalledWith({ where: { ...collectionScope, id: requestId }, select: { id: true } });
  expect(db.collection.update).not.toHaveBeenCalled();
});

test("persists and loads incomplete requests directly under the selected project", async () => {
  db.savedRequest.create.mockResolvedValue({ id: requestId, updatedAt });
  const created = await requests.POST(req("POST", { projectId, name: "Scratch" }));
  expect(created.status).toBe(201);
  expect(db.savedRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    name: "Scratch", project: { connect: { id: projectId, workspaceId: ownerId } }, method: null, url: null, timeoutMs: null,
  }) }));
  const data = db.savedRequest.create.mock.calls[0][0].data;
  expect(data).not.toHaveProperty("collection");
  expect(data.config).toBeDefined();

  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ id: requestId, projectId, collectionId: null, name: "Scratch",
    method: null, url: null, timeoutMs: null, config: null, updatedAt });
  const opened = await requests.GET(req("GET", undefined, "?" + new URLSearchParams({ projectId, requestId })));
  expect(opened.status).toBe(200);
  expect(await opened.json()).toMatchObject({ id: requestId, collectionId: null, method: null, incomplete: true });
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenLastCalledWith({ where: { id: requestId, projectId, collectionId: null,
    project: { id: projectId, workspaceId: ownerId } } });

  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ updatedAt });
  db.savedRequest.update.mockResolvedValue({ id: requestId, updatedAt: new Date(updatedAt.getTime() + 1) });
  const completed = await requests.PATCH(req("PATCH", { projectId, collectionId: null, requestId, name: "Scratch", draft,
    revision: updatedAt.toISOString() }));
  expect(completed.status).toBe(200);
  expect(db.savedRequest.update).toHaveBeenCalledWith(expect.objectContaining({ where: {
    id: requestId, projectId, collectionId: null, project: { id: projectId, workspaceId: ownerId }, updatedAt,
  } }));
});

test("stores an unresolved URL template with a revision-checked DELETE method edit", async () => {
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ updatedAt });
  db.savedRequest.update.mockImplementation(async ({ data }) => ({ id: requestId, updatedAt: data.updatedAt }));
  const template = "{{baseUrl}}/v1/resource";
  const response = await requests.PATCH(req("PATCH", { ...scope, name: "Template", revision: updatedAt.toISOString(),
    draft: { method: "DELETE", url: template, timeoutMs: 5200, config: { headers: [], queries: [], auth: { type: "none" } } } }));
  expect(response.status).toBe(200);
  expect(db.savedRequest.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { ...requestScope, updatedAt }, data: expect.objectContaining({ method: "DELETE", url: template }),
  }));
  const row = db.savedRequest.update.mock.calls[0][0].data;
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...row, id: requestId, collectionId });
  const reopened = await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)));
  expect(await reopened.json()).toMatchObject({ method: "DELETE", url: template, incomplete: false });
});

test("round-trips incomplete document text through the authorized save and load handlers", async () => {
  for (const url of ["", "https://", "still typing", "{{baseUrl}/v1/resource"]) {
    db.savedRequest.findUniqueOrThrow.mockResolvedValue({ updatedAt });
    db.savedRequest.update.mockImplementation(async ({ data }) => ({ id: requestId, updatedAt: data.updatedAt }));
    const settings = { url, method: "POST", timeoutMs: 5200, config: {
      headers: [{ key: "", value: "value only" }, { key: "X-Draft ", value: "" }],
      queries: [{ key: "", value: "{{partial" }], auth: { type: "none" }, bodyText: '{ "draft": ',
    } };
    const updated = await requests.PATCH(req("PATCH", { ...scope, name: "Unfinished document", revision: updatedAt.toISOString(), draft: settings }));
    expect(updated.status).toBe(200);
    expect(db.savedRequest.update).toHaveBeenLastCalledWith(expect.objectContaining({ where: { ...requestScope, updatedAt } }));
    const row = db.savedRequest.update.mock.lastCall![0].data;
    db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...row, id: requestId, collectionId });
    const reopened = await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)));
    expect(await reopened.json()).toMatchObject(settings);
  }
});

test("enforces credential and size restrictions on draft saves sent directly to the API", async () => {
  const settings = { ...draft, url: "http://?token=fixture-url-token", config: {
    headers: [{ key: "X-Trace", value: "fixture-body-token" }], queries: [], auth: { type: "none" }, bodyText: '{"password":"fixture-body-token',
  } };
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ updatedAt });
  db.savedRequest.update.mockImplementation(async ({ data }) => ({ id: requestId, updatedAt: data.updatedAt }));
  const body = { ...scope, name: "Unfinished document", revision: updatedAt.toISOString() };
  expect((await requests.PATCH(req("PATCH", { ...body, draft: settings }))).status).toBe(200);
  expect(JSON.stringify(db.savedRequest.update.mock.lastCall![0].data)).not.toMatch(/fixture-(body|url)-token/);
  expect((await requests.PATCH(req("PATCH", { ...body, draft: { ...settings, url: "x".repeat(4097) } }))).status).toBe(400);
  expect((await requests.PATCH(req("PATCH", { ...body, draft: { ...settings, url: "http://person:private@" } }))).status).toBe(400);
  const deeplyNested = "[".repeat(26) + "0" + "]".repeat(26);
  expect((await requests.PATCH(req("PATCH", { ...body, draft: { ...settings,
    config: { ...settings.config, bodyText: deeplyNested } } }))).status).toBe(400);
  expect(db.savedRequest.update).toHaveBeenCalledTimes(1);
});

test("returns flat project-scoped data as a recursive folder summary", async () => {
  const childId = "9d58b41f-ae92-4eed-9521-cace5eee4a13";
  db.project.findMany.mockResolvedValue([{ id: projectId, name: "Fixture", description: "" }]);
  db.$queryRaw.mockResolvedValue([
    { id: collectionId, projectId, name: "Parent", parent: null, folder: true },
    { id: childId, projectId, name: "Child", parent: collectionId, folder: true, imported: updatedAt },
    { id: requestId, projectId, name: "Root request", parent: null, method: "GET", folder: false },
    { id: "nested-request", projectId, name: "Nested request", parent: childId, method: null, folder: false },
  ]);
  const response = await projects.GET(req("GET"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ projects: [{
    requests: [{ id: requestId, incomplete: false }],
    collections: [{ id: collectionId, children: [{ id: childId, importOrder: updatedAt.getTime(), requests: [{ incomplete: true }] }] }],
  }] });
});

test("reports missing or cross-project references without exposing database errors", async () => {
  db.collection.create.mockRejectedValue({ code: "P2025", message: "hidden" });
  db.savedRequest.findUniqueOrThrow.mockRejectedValue({ code: "P2025", message: "hidden" });
  const created = await collections.POST(req("POST", { projectId, name: "Missing parent" }));
  expect(created.status).toBe(404);
  const patched = await requests.PATCH(req("PATCH", { ...scope, name: "Fixture", draft, revision: updatedAt.toISOString() }));
  expect(patched.status).toBe(404);
  expect(await patched.text()).not.toContain("hidden");
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith(expect.objectContaining({ where: requestScope, select: expect.objectContaining({ updatedAt: true }) }));
  expect(db.savedRequest.update).not.toHaveBeenCalled();
});

test("saves sanitized data, loads without executing, and scopes updates and deletion", async () => {
  const target = vi.fn();
  vi.stubGlobal("fetch", target);
  db.savedRequest.create.mockResolvedValue({ id: requestId, updatedAt });
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...draft, id: requestId, collectionId, name: "Registration", updatedAt });
  db.savedRequest.update.mockImplementation(({ data }) => ({ id: requestId, updatedAt: data.updatedAt }));
  db.savedRequest.delete.mockResolvedValue({ id: requestId });
  const created = await requests.POST(req("POST", { projectId, collectionId, name: "Registration", draft }));
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({ id: requestId, revision: updatedAt.toISOString() });
  const data = db.savedRequest.create.mock.calls[0][0].data;
  expect(data.collection.connect).toEqual(collectionScope);
  expect(data.config).toMatchObject({ needsSecrets: true, auth: { type: "bearer" }, body: { password: "" } });
  expect(JSON.stringify(data)).not.toMatch(/test-only-credential|fixture-password/);
  expect(db.workspaceActivity.create).toHaveBeenCalledWith({ data: { workspaceId: ownerId, actorId: ownerId, action: "created", resourceType: "saved request", resourceId: requestId } });
  const opened = await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)));
  expect(await opened.json()).toMatchObject({ config: data.config, revision: updatedAt.toISOString() });
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith({ where: requestScope });
  const updated = await requests.PATCH(req("PATCH", { ...scope, name: "Updated", draft, revision: updatedAt.toISOString() }));
  expect(updated.status).toBe(200);
  expect(Date.parse((await updated.json()).revision)).toBeGreaterThan(updatedAt.getTime());
  expect((await requests.DELETE(req("DELETE", scope))).status).toBe(200);
  expect(db.savedRequest.delete).toHaveBeenCalledWith(expect.objectContaining({ where: requestScope }));
  expect(target).not.toHaveBeenCalled();
});

test("rejects a replayed request revision and leaves the newer scoped request intact", async () => {
  let revision = updatedAt;
  db.savedRequest.findUniqueOrThrow.mockImplementation(() => ({ updatedAt: revision }));
  db.savedRequest.update.mockImplementation(({ data }) => {
    revision = data.updatedAt;
    return { id: requestId, updatedAt: revision };
  });
  const body = { ...scope, name: "First save", draft, revision: updatedAt.toISOString() };
  const first = await requests.PATCH(req("PATCH", body));
  expect(first.status).toBe(200);
  const stale = await requests.PATCH(req("PATCH", { ...body, name: "Stale edit" }));
  expect(stale.status).toBe(409);
  expect((await stale.json()).message).toContain("changed elsewhere");
  expect((await requests.PATCH(req("PATCH", { ...body, revision: "invalid" }))).status).toBe(400);
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith(expect.objectContaining({ where: requestScope, select: expect.objectContaining({ updatedAt: true }) }));
  expect(db.savedRequest.update).toHaveBeenCalledTimes(1);
  expect(db.workspaceActivity.create).toHaveBeenCalledTimes(1);
});

test("requires revisions and distinguishes partial updates from an explicit clear", async () => {
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ updatedAt });
  db.savedRequest.update.mockImplementation(({ data }) => ({ id: requestId, updatedAt: data.updatedAt }));
  const revision = updatedAt.toISOString();
  expect((await requests.PATCH(req("PATCH", { ...scope, name: "Rename only" }))).status).toBe(400);
  expect((await requests.PATCH(req("PATCH", { ...scope, revision }))).status).toBe(400);
  expect(db.savedRequest.update).not.toHaveBeenCalled();
  expect((await requests.PATCH(req("PATCH", { ...scope, revision, name: "Rename only" }))).status).toBe(200);
  expect(db.savedRequest.update.mock.lastCall![0].data).toEqual({ name: "Rename only", updatedAt: expect.any(Date) });
  expect((await requests.PATCH(req("PATCH", { ...scope, revision, draft }))).status).toBe(200);
  expect(db.savedRequest.update.mock.lastCall![0].data).not.toHaveProperty("name");
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...draft, updatedAt });
  expect((await requests.PATCH(req("PATCH", { ...scope, revision, draft: { url: "partial", config: { bodyText: "{ " } } }))).status).toBe(200);
  expect(db.savedRequest.update.mock.lastCall![0].data).toMatchObject({ method: draft.method, url: "partial", timeoutMs: draft.timeoutMs,
    config: { headers: draft.config.headers, queries: draft.config.queries, bodyText: "{ " } });
  expect((await requests.PATCH(req("PATCH", { ...scope, revision, draft: { method: "GET" } }))).status).toBe(200);
  expect(db.savedRequest.update.mock.lastCall![0].data).toMatchObject({ method: "GET", config: { body: { email: "test@example.test", password: "" } } });
  expect((await requests.PATCH(req("PATCH", { ...scope, revision, draft: null }))).status).toBe(200);
  expect(db.savedRequest.update.mock.lastCall![0].data).toMatchObject({ url: null, method: null, timeoutMs: null });
});

test("protects duplicate sensitive JSON properties on writes, existing reads, and copies", async () => {
  const dummy = "duplicate-member-dummy";
  const bodyText = `{"s\\u0065cret":"${dummy}","secret":"","notes":"${dummy}","${dummy}":true,"n":1e5000,"value":1,"value":2}`;
  const input = { ...draft, config: { ...draft.config, bodyText } };
  db.savedRequest.create.mockResolvedValue({ id: requestId, updatedAt });
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...input, id: requestId, collectionId, name: "Fixture", updatedAt });
  const sanitized = '{"s\\u0065cret":"","secret":"","notes":"","":true,"n":1e5000,"value":1,"value":2}';
  expect((await requests.POST(req("POST", { projectId, collectionId, name: "Fixture", draft: input }))).status).toBe(201);
  expect(db.savedRequest.create.mock.lastCall![0].data.config.bodyText).toBe(sanitized);
  const loaded = await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)));
  expect((await loaded.json()).config.bodyText).toBe(sanitized);
  expect((await requests.POST(req("POST", { projectId, collectionId, sourceId: requestId }))).status).toBe(201);
  expect(db.savedRequest.create.mock.lastCall![0].data.config.bodyText).toBe(sanitized);
});

test("resolves a stable request ID only after verifying project scope", async () => {
  const search = "?" + new URLSearchParams({ projectId, requestId, lookup: "project" });
  const lookup = () => requests.GET(req("GET", undefined, search));
  db.project.findUnique.mockResolvedValueOnce(null).mockResolvedValue({ id: projectId });
  const inaccessible = await lookup();
  expect(inaccessible.status).toBe(404);
  expect((await inaccessible.json()).code).toBe("request-inaccessible");
  expect(db.savedRequest.findUniqueOrThrow).not.toHaveBeenCalled();
  db.savedRequest.findUniqueOrThrow.mockRejectedValueOnce({ code: "P2025" })
    .mockResolvedValueOnce({ ...draft, id: requestId, name: "Fixture", collectionId, updatedAt });
  const missing = await lookup();
  expect(missing.status).toBe(404);
  expect((await missing.json()).code).toBe("request-missing");
  expect(await (await lookup()).json()).toMatchObject({ id: requestId, collectionId, revision: updatedAt.toISOString() });
  expect(db.project.findUnique).toHaveBeenCalledWith({ where: projectScope, select: { id: true } });
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: requestId, projectId, project: projectScope } });
});

test("duplicates inside a transaction and reconnects the same scoped collection", async () => {
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...draft, id: requestId, collectionId, name: "Registration" });
  db.savedRequest.create.mockResolvedValue({ id: requestId, updatedAt });
  expect((await requests.POST(req("POST", { projectId, collectionId, sourceId: requestId }))).status).toBe(201);
  expect(db.$transaction).toHaveBeenCalledTimes(1);
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith({ where: requestScope });
  expect(db.savedRequest.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ name: "Registration (copy)", collection: { connect: collectionScope } }),
  }));
});

test("the initial migration cascades owned subtrees and restricts deleting a referenced user", () => {
  const sql = readFileSync(new URL("../../prisma/migrations/20261209000000_workspace/migration.sql", import.meta.url), "utf8");
  expect(sql).toMatch(/ALTER TABLE "Collection".*REFERENCES "Project"\("id"\) ON DELETE CASCADE/);
  expect(sql).toMatch(/ALTER TABLE "SavedRequest".*REFERENCES "Collection"\("id"\) ON DELETE CASCADE/);
  expect(sql).toMatch(/ALTER TABLE "Project".*REFERENCES "User"\("id"\) ON DELETE RESTRICT/);
});

test("prepares a transactional non-destructive backfill for existing saved requests", () => {
  const sql = readFileSync(new URL("../../prisma/migrations/20261212000000_recursive_explorer/migration.sql", import.meta.url), "utf8");
  expect(sql).toMatch(/BEGIN;/);
  expect(sql).toMatch(/SET "projectId" = collection\."projectId"/);
  expect(sql).toMatch(/SavedRequest project backfill incomplete/);
  expect(sql).toMatch(/ALTER COLUMN "collectionId" DROP NOT NULL/);
  expect(sql).toMatch(/FOREIGN KEY \("parentCollectionId", "projectId"\)/);
  expect(sql).toMatch(/FOREIGN KEY \("collectionId", "projectId"\)/);
  expect(sql).toMatch(/COMMIT;/);
  expect(sql).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM/i);
});
