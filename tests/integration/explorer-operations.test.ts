/** Purpose: Verifies authorized Explorer operations and their transactional persistence rules. */

import { beforeEach, expect, test, vi } from "vitest";
import * as operations from "@/app/api/workspace/explorer-operations/route";

const db = vi.hoisted(() => ({
  project: { findUniqueOrThrow: vi.fn(), findMany: vi.fn() },
  collection: { findMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  savedRequest: { findMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  workspaceMember: { findUnique: vi.fn() }, workspaceActivity: { create: vi.fn() },
  $queryRaw: vi.fn(), $transaction: vi.fn(),
}));
const user = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ workspaceDb: () => db }));
vi.mock("@/lib/auth", () => ({ currentUser: user }));

const workspaceId = "1a58b41f-ae92-4eed-9521-cace5eee4a10";
const userId = "8a58b41f-ae92-4eed-9521-cace5eee4a10";
const projectId = "9d58b41f-ae92-4eed-9521-cace5eee4a10";
const folderId = "9d58b41f-ae92-4eed-9521-cace5eee4a11";
const childId = "9d58b41f-ae92-4eed-9521-cace5eee4a12";
const destinationId = "9d58b41f-ae92-4eed-9521-cace5eee4a13";
const requestId = "9d58b41f-ae92-4eed-9521-cace5eee4a14";
const request = (data: object) => new Request("http://localhost:3000/api/workspace/explorer-operations", {
  method: "POST", headers: { "Content-Type": "application/json", "X-Studio-Request": "1", "X-Studio-Workspace": workspaceId, Origin: "http://localhost:3000" }, body: JSON.stringify(data),
});
const folderRows = [
  { id: folderId, name: "Parent", parentCollectionId: null },
  { id: childId, name: "Child", parentCollectionId: folderId },
  { id: destinationId, name: "Destination", parentCollectionId: null },
];
const saved = { id: requestId, projectId, collectionId: childId, name: "Incomplete", method: null, url: null, timeoutMs: null, config: null, updatedAt: new Date(0) };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "configured-for-mocks");
  user.mockResolvedValue({ id: userId, emailVerified: true });
  db.$transaction.mockImplementation(async (operation) => operation(db));
  db.$queryRaw.mockResolvedValue([{ id: workspaceId }]);
  db.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER", workspace: { id: workspaceId, type: "TEAM", name: "Team" } });
  db.project.findUniqueOrThrow.mockResolvedValue({ id: projectId });
  db.project.findMany.mockResolvedValue([]);
  db.collection.findMany.mockResolvedValue(folderRows);
  db.collection.findUniqueOrThrow.mockResolvedValue({ id: destinationId });
  db.collection.create.mockImplementation(async ({ data }) => ({ id: `${data.name}-new` }));
  db.savedRequest.findUniqueOrThrow.mockResolvedValue(saved);
  db.savedRequest.findMany.mockImplementation(async ({ where }) => where.collectionId === childId ? [saved] : []);
  db.savedRequest.create.mockImplementation(async ({ data }) => ({ id: `${data.name}-new` }));
  db.workspaceActivity.create.mockResolvedValue({});
});

test("moves IDs in place and returns the refreshed project catalog", async () => {
  const response = await operations.POST(request({ projectId, operation: "move", resources: [{ kind: "request", id: requestId }], destinationId }));
  expect(response.status).toBe(200);
  expect(db.savedRequest.update).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: requestId, projectId, project: { id: projectId, workspaceId } }),
    data: { collectionId: destinationId, updatedAt: saved.updatedAt },
  }));
  expect(db.savedRequest.create).not.toHaveBeenCalled();
  expect(db.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId } }));
});

test("copies folders recursively, including incomplete descendants, with new IDs", async () => {
  const response = await operations.POST(request({ projectId, operation: "copy", resources: [{ kind: "folder", id: folderId }], destinationId }));
  expect(response.status).toBe(200);
  expect(db.collection.create).toHaveBeenCalledTimes(2);
  expect(db.collection.create).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: { name: "Parent (copy)", projectId, parentCollectionId: destinationId } }));
  expect(db.collection.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: { name: "Child (copy)", projectId, parentCollectionId: "Parent (copy)-new" } }));
  expect(db.savedRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
    name: "Incomplete (copy)", projectId, collectionId: "Child (copy)-new", method: null,
  }) }));
  expect((await response.json()).resources).toHaveLength(3);
});

test("preflights bulk moves atomically when a destination name conflicts", async () => {
  db.collection.findMany.mockResolvedValue([...folderRows, { id: "conflict", name: "Parent", parentCollectionId: destinationId }]);
  const response = await operations.POST(request({ projectId, operation: "move", resources: [
    { kind: "request", id: requestId }, { kind: "folder", id: folderId },
  ], destinationId }));
  expect(response.status).toBe(400);
  expect(db.savedRequest.update).not.toHaveBeenCalled();
  expect(db.collection.update).not.toHaveBeenCalled();
});

test("duplicates resources in their own persisted parents within one operation", async () => {
  const response = await operations.POST(request({ projectId, operation: "duplicate", resources: [
    { kind: "folder", id: folderId }, { kind: "request", id: requestId },
  ] }));
  expect(response.status).toBe(200);
  expect(db.collection.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
    data: { name: "Parent (copy)", projectId, parentCollectionId: null },
  }));
  expect(db.savedRequest.create).toHaveBeenCalledTimes(1);

  const nested = await operations.POST(request({ projectId, operation: "duplicate", resources: [{ kind: "folder", id: childId }] }));
  expect(nested.status).toBe(200);
  expect(db.collection.create).toHaveBeenLastCalledWith(expect.objectContaining({
    data: { name: "Child (copy)", projectId, parentCollectionId: folderId },
  }));
  expect(db.savedRequest.create).toHaveBeenLastCalledWith(expect.objectContaining({
    data: expect.objectContaining({ collectionId: "Child (copy)-new" }),
  }));
});

test("rejects a paste destination on Duplicate so a copy cannot be nested by the caller", async () => {
  const response = await operations.POST(request({ projectId, operation: "duplicate", destinationId: folderId,
    resources: [{ kind: "folder", id: folderId }] }));
  expect(response.status).toBe(400);
  expect(db.collection.create).not.toHaveBeenCalled();
});

test("allows duplicate names for copies by generating a unique suffix", async () => {
  db.savedRequest.findMany.mockImplementation(async ({ where }) => where.collectionId === undefined ? [{ name: "Incomplete (copy)", collectionId: destinationId }] : []);
  const response = await operations.POST(request({ projectId, operation: "copy", resources: [{ kind: "request", id: requestId }], destinationId }));
  expect(response.status).toBe(200);
  expect(db.savedRequest.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: "Incomplete (copy 2)" }) }));
});

test("rejects folder cycles before writes", async () => {
  const response = await operations.POST(request({ projectId, operation: "move", resources: [{ kind: "folder", id: folderId }], destinationId: childId }));
  expect(response.status).toBe(400);
  expect(db.collection.update).not.toHaveBeenCalled();
});

test("rejects unauthorized workspace roles before touching project resources", async () => {
  db.workspaceMember.findUnique.mockResolvedValue({ role: "VIEWER", workspace: { id: workspaceId, type: "TEAM", name: "Team" } });
  const response = await operations.POST(request({ projectId, operation: "delete", resources: [{ kind: "folder", id: folderId }], destinationId: null }));
  expect(response.status).toBe(403);
  expect(db.project.findUniqueOrThrow).not.toHaveBeenCalled();
  expect(db.collection.delete).not.toHaveBeenCalled();
});
