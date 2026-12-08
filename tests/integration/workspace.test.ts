/** Purpose: Exercises actual workspace route handlers with mocked Prisma delegates and no database connection. */

import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import * as projects from "@/app/api/workspace/projects/route";
import * as collections from "@/app/api/workspace/collections/route";
import * as requests from "@/app/api/workspace/requests/route";

const db = vi.hoisted(() => ({
  project: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  collection: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  savedRequest: { create: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ workspaceDb: () => db }));

const projectId = "9d58b41f-ae92-4eed-9521-cace5eee4a10";
const collectionId = "9d58b41f-ae92-4eed-9521-cace5eee4a11";
const requestId = "9d58b41f-ae92-4eed-9521-cace5eee4a12";
const scope = { projectId, collectionId, requestId };
const projectScope = { id: projectId, ownerId: null };
const collectionScope = { id: collectionId, projectId, project: projectScope };
const requestScope = { id: requestId, collectionId, collection: collectionScope };
const draft = { method: "POST", url: "http://127.0.0.1:4000/api/register", timeoutMs: 5200,
  config: { headers: [], queries: [], auth: { type: "bearer", value: "test-only-credential" }, body: { email: "test@example.test", password: "fixture-password" } } };

function req(method: string, data?: object, search = "", host = "http://localhost:3000", origin?: string) {
  return new Request(host + "/api/workspace/check" + search, { method,
    headers: { ...(data && { "Content-Type": "application/json" }), ...(origin && { origin }) },
    body: data && JSON.stringify(data),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "configured-for-mocks");
});

test("requires development opt-in and a configured database", async () => {
  vi.stubEnv("NODE_ENV", "production");
  expect((await projects.GET(req("GET"))).status).toBe(404);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "false");
  expect((await projects.GET(req("GET"))).status).toBe(404);
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "");
  expect((await projects.GET(req("GET"))).status).toBe(503);
  expect(db.project.findMany).not.toHaveBeenCalled();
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

test("lists local projects and creates, edits and deletes with local ownership predicates", async () => {
  db.project.findMany.mockResolvedValue([{ id: projectId, name: "Fixture", description: "", collections: [] }]);
  db.project.create.mockResolvedValue({ id: projectId });
  db.project.update.mockResolvedValue({ id: projectId });
  db.project.delete.mockResolvedValue({ id: projectId });
  expect(await (await projects.GET(req("GET"))).json()).toMatchObject({ projects: [{ id: projectId }] });
  expect(db.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: null } }));
  expect((await projects.POST(req("POST", { name: " Fixture " }))).status).toBe(201);
  expect(db.project.create).toHaveBeenCalledWith(expect.objectContaining({ data: { name: "Fixture", description: "", ownerId: null } }));
  expect((await projects.PATCH(req("PATCH", { projectId, name: "Updated", description: "Description" }))).status).toBe(200);
  expect(db.project.update).toHaveBeenCalledWith(expect.objectContaining({ where: projectScope, data: { name: "Updated", description: "Description" } }));
  expect((await projects.DELETE(req("DELETE", { projectId }))).status).toBe(200);
  expect(db.project.delete).toHaveBeenCalledWith(expect.objectContaining({ where: projectScope }));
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

test("reports missing or cross-project references without exposing database errors", async () => {
  db.collection.create.mockRejectedValue({ code: "P2025", message: "hidden" });
  db.savedRequest.update.mockRejectedValue({ code: "P2025", message: "hidden" });
  const created = await collections.POST(req("POST", { projectId, name: "Missing parent" }));
  expect(created.status).toBe(404);
  const patched = await requests.PATCH(req("PATCH", { ...scope, name: "Fixture", draft }));
  expect(patched.status).toBe(404);
  expect(await patched.text()).not.toContain("hidden");
  expect(db.savedRequest.update).toHaveBeenCalledWith(expect.objectContaining({ where: requestScope }));
});

test("saves sanitized data, loads without executing, and scopes updates and deletion", async () => {
  const target = vi.fn();
  vi.stubGlobal("fetch", target);
  db.savedRequest.create.mockResolvedValue({ id: requestId });
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...draft, id: requestId, collectionId, name: "Registration" });
  db.savedRequest.update.mockResolvedValue({ id: requestId });
  db.savedRequest.delete.mockResolvedValue({ id: requestId });
  expect((await requests.POST(req("POST", { projectId, collectionId, name: "Registration", draft }))).status).toBe(201);
  const data = db.savedRequest.create.mock.calls[0][0].data;
  expect(data.collection.connect).toEqual(collectionScope);
  expect(data.config).toMatchObject({ needsSecrets: true, auth: { type: "bearer" }, body: { password: "" } });
  expect(JSON.stringify(data)).not.toMatch(/test-only-credential|fixture-password/);
  const opened = await requests.GET(req("GET", undefined, "?" + new URLSearchParams(scope)));
  expect((await opened.json()).config).toEqual(data.config);
  expect(db.savedRequest.findUniqueOrThrow).toHaveBeenCalledWith({ where: requestScope });
  expect((await requests.PATCH(req("PATCH", { ...scope, name: "Updated", draft }))).status).toBe(200);
  expect((await requests.DELETE(req("DELETE", scope))).status).toBe(200);
  expect(db.savedRequest.delete).toHaveBeenCalledWith(expect.objectContaining({ where: requestScope }));
  expect(target).not.toHaveBeenCalled();
});

test("duplicates inside a transaction and reconnects the same scoped collection", async () => {
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.savedRequest.findUniqueOrThrow.mockResolvedValue({ ...draft, id: requestId, collectionId, name: "Registration" });
  db.savedRequest.create.mockResolvedValue({ id: requestId });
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
