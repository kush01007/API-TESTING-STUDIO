/** Purpose: Exercises environment routes and sandbox execution with mocked membership and persistence. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as environments from "@/app/api/workspace/environments/route";
import { POST as manual } from "@/app/api/playground/request/route";
import { POST as generate } from "@/app/api/playground/tests/generate/route";
import { POST as run } from "@/app/api/playground/tests/run/route";
import { POST as assertResponse } from "@/app/api/playground/tests/assert/route";

const { db, currentUser } = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(), $transaction: vi.fn(), workspaceMember: { findUnique: vi.fn() }, workspaceActivity: { create: vi.fn() },
    project: { findUnique: vi.fn() }, environment: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    environmentSelection: { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  }, currentUser: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ currentUser }));
vi.mock("@/lib/db", () => ({ workspaceDb: () => db }));

const studio = "http://localhost:3000";
const sandbox = "http://127.0.0.1:4000";
const ownerId = "10550505-0505-4505-8505-505050505050";
const editorId = "20550505-0505-4505-8505-505050505050";
const workspaceId = "30550505-0505-4505-8505-505050505050";
const projectId = "40550505-0505-4505-8505-505050505050";
const otherId = "50550505-0505-4505-8505-505050505050";
const originalSecret = "environment-only-secret-fixture";
const replacementSecret = "replacement-environment-fixture";
const date = new Date("2026-12-11T09:00:00.000Z");
const template = { url: "{{baseUrl}}/api/register", method: "POST", headers: { "x-fixture": "{{token}}" }, body: { message: "{{token}}" } };
type Row = { id: string; projectId: string; name: string; updatedAt: Date; variables: unknown };
const records = new Map<string, Row>();
const preferences = new Map<string, string>();
const membership = (role: string) => ({ role, workspace: { id: workspaceId, name: "Test team", type: "TEAM" } });
const query = (id?: string) => `?projectId=${projectId}${id ? `&environmentId=${id}` : ""}`;

function request(method: string, body?: unknown, search = "", headers: Record<string, string> = {}) {
  return new Request(`${studio}/api/fixture${search}`, { method, headers: {
    "Content-Type": "application/json", Origin: studio, "X-Studio-Request": "1", "X-Studio-Workspace": workspaceId, ...headers,
  }, ...(body !== undefined && { body: JSON.stringify(body) }) });
}

function scope(id: string, overrides: Record<string, string> = {}) {
  return { "X-Studio-Project": projectId, "X-Studio-Environment": id, ...overrides };
}

async function create(variables: unknown[] = [{ name: "baseUrl", type: "text", value: sandbox, enabled: true },
  { name: "token", type: "secret", value: originalSecret, enabled: true }], name = "Development") {
  const reply = await environments.POST(request("POST", { projectId, name, variables }));
  expect(reply.status).toBe(201);
  return reply.json();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("WORKSPACE_PERSISTENCE_ENABLED", "true");
  vi.stubEnv("DATABASE_URL", "mock-unused");
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", Buffer.alloc(32, 6).toString("base64"));
  vi.stubGlobal("fetch", vi.fn());
  records.clear();
  preferences.clear();
  currentUser.mockResolvedValue({ id: ownerId, emailVerified: true });
  db.$queryRaw.mockResolvedValue([{ id: workspaceId }]);
  db.$transaction.mockImplementation(async (run) => run(db));
  db.workspaceMember.findUnique.mockImplementation(async ({ where }) => where.workspaceId_userId.workspaceId === workspaceId ? membership("OWNER") : null);
  db.project.findUnique.mockImplementation(async ({ where }) => where.id === projectId && where.workspaceId === workspaceId ? { id: projectId } : null);
  db.environment.create.mockImplementation(async ({ data }) => {
    if ([...records.values()].some((row) => row.projectId === data.projectId && row.name === data.name)) throw { code: "P2002" };
    const row = { ...data, updatedAt: date };
    records.set(data.id, row);
    return row;
  });
  db.environment.findMany.mockImplementation(async ({ where }) => [...records.values()].filter((row) => row.projectId === where.projectId)
    .map(({ id, name, updatedAt }) => ({ id, name, updatedAt })));
  db.environment.findUnique.mockImplementation(async ({ where }) => {
    const row = records.get(where.id);
    return row && row.projectId === where.projectId && where.project.workspaceId === workspaceId ? row : null;
  });
  db.environment.update.mockImplementation(async ({ where, data }) => {
    const row = { ...records.get(where.id)!, ...data, updatedAt: new Date(date.getTime() + 2000) };
    records.set(where.id, row);
    return row;
  });
  db.environment.delete.mockImplementation(async ({ where }) => {
    if (where.projectId !== projectId || where.project.workspaceId !== workspaceId || !records.delete(where.id)) throw { code: "P2025" };
    for (const [key, id] of preferences) if (id === where.id) preferences.delete(key);
    return { id: where.id };
  });
  db.environmentSelection.findUnique.mockImplementation(async ({ where }) => ({ environmentId: preferences.get(`${where.userId_projectId.userId}/${where.userId_projectId.projectId}`) }));
  db.environmentSelection.upsert.mockImplementation(async ({ create }) => preferences.set(`${create.userId}/${create.projectId}`, create.environmentId));
  db.environmentSelection.deleteMany.mockImplementation(async ({ where }) => preferences.delete(`${where.userId}/${where.projectId}`));
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test("creates an environment with encrypted secrets and returns safe metadata to readers", async () => {
  const result = await create();
  expect(result.variables).toEqual([{ id: expect.any(String), name: "baseUrl", type: "text", value: sandbox, enabled: true },
    { id: expect.any(String), name: "token", type: "secret", configured: true, enabled: true }]);
  expect(db.environment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ variables: {
    version: 1, entries: [expect.objectContaining({ type: "text" }), expect.objectContaining({ type: "secret", encrypted: {
      iv: expect.any(String), tag: expect.any(String), data: expect.any(String),
    } })],
  } }) }));
  expect(JSON.stringify(records.get(result.id))).not.toContain(originalSecret);
  db.workspaceMember.findUnique.mockResolvedValue(membership("VIEWER"));
  expect(await (await environments.GET(request("GET", undefined, query(result.id)))).json()).toEqual(result);
  expect(await (await environments.GET(request("GET", undefined, query()))).json()).toEqual({ environments: [{ id: result.id, name: result.name, updatedAt: result.updatedAt }], activeId: null });
  expect(JSON.stringify(db.workspaceActivity.create.mock.calls)).not.toContain(originalSecret);
});

test("updates and renames an environment, replaces secrets, and handles stale revisions", async () => {
  const env = await create();
  const body = { projectId, name: "Updated", environmentId: env.id, revision: env.updatedAt,
    variables: env.variables.map((row: { type: string }) => row.type === "secret" ? { ...row, value: replacementSecret } : row) };
  const response = await environments.PATCH(request("PATCH", body));
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain(replacementSecret);
  expect(db.workspaceActivity.create.mock.calls.map(([{ data }]) => data.action)).toEqual(["created", "updated", "renamed"]);
  expect((await environments.PATCH(request("PATCH", body))).status).toBe(409);
  const mockFetch = vi.mocked(fetch).mockImplementation(async (outbound) => Response.json({ echoed: (outbound as Request).headers.get("x-fixture") }));
  const reply = await manual(request("POST", template, "", scope(env.id)));
  expect(reply.status).toBe(200);
  expect((await reply.json()).body).toEqual({ echoed: "[redacted]" });
  expect((mockFetch.mock.calls[0][0] as Request).headers.get("x-fixture")).toBe(replacementSecret);
  expect((await manual(request("POST", template, "", scope(env.id, { "X-Studio-Environment-Revision": env.updatedAt })))).status).toBe(409);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

test("duplicates public values and metadata without credentials, rejects duplicate names, and deletes scoped selections", async () => {
  const env = await create();
  const duplicate = await environments.POST(request("POST", { projectId, name: "Copy", sourceId: env.id }));
  expect(duplicate.status).toBe(201);
  const copy = await duplicate.json();
  expect(copy.variables).toEqual([{ ...env.variables[0], id: expect.any(String) }, { ...env.variables[1], id: expect.any(String), configured: false }]);
  expect(copy.variables[0].id).not.toBe(env.variables[0].id);
  expect((await environments.POST(request("POST", { projectId, name: "Copy" }))).status).toBe(409);
  expect((await environments.PUT(request("PUT", { projectId, environmentId: copy.id }))).status).toBe(200);
  expect((await environments.DELETE(request("DELETE", { projectId, environmentId: copy.id }))).status).toBe(200);
  expect(await (await environments.GET(request("GET", undefined, query()))).json()).toMatchObject({ activeId: null });
  expect(db.workspaceActivity.create.mock.calls.map(([{ data }]) => data.action)).toEqual(["created", "duplicated", "deleted"]);
});

test("stores each member's selection independently, including Viewer selection and clearing", async () => {
  const dev = await create([]);
  const staging = await create([], "Staging");
  expect((await environments.PUT(request("PUT", { projectId, environmentId: dev.id }))).status).toBe(200);
  currentUser.mockResolvedValue({ id: editorId, emailVerified: true });
  db.workspaceMember.findUnique.mockResolvedValue(membership("VIEWER"));
  expect((await environments.PUT(request("PUT", { projectId, environmentId: staging.id, userId: ownerId }))).status).toBe(200);
  expect(await (await environments.GET(request("GET", undefined, query()))).json()).toMatchObject({ activeId: staging.id });
  expect((await environments.PUT(request("PUT", { projectId, environmentId: null }))).status).toBe(200);
  expect(await (await environments.GET(request("GET", undefined, query()))).json()).toMatchObject({ activeId: null });
  expect(preferences.get(`${ownerId}/${projectId}`)).toBe(dev.id);
});

test("checks project/workspace scope, Viewer restrictions, and membership changes before environment use", async () => {
  const env = await create();
  currentUser.mockResolvedValue({ id: editorId, emailVerified: true });
  db.workspaceMember.findUnique.mockResolvedValue(membership("EDITOR"));
  vi.mocked(fetch).mockImplementation(async () => Response.json({ success: true }, { status: 201 }));
  expect((await manual(request("POST", template, "", scope(env.id)))).status).toBe(200);
  expect((await manual(request("POST", template, "", scope(env.id, { "X-Studio-Project": otherId })))).status).toBe(404);
  expect(db.environment.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: env.id, projectId: otherId, project: { workspaceId, id: otherId } } }));
  db.workspaceMember.findUnique.mockResolvedValue(membership("VIEWER"));
  expect((await environments.POST(request("POST", { projectId, name: "Denied" }))).status).toBe(403);
  expect((await environments.DELETE(request("DELETE", { projectId, environmentId: env.id }))).status).toBe(403);
  expect((await manual(request("POST", template, "", scope(env.id)))).status).toBe(403);
  db.workspaceMember.findUnique.mockResolvedValue(null);
  expect((await environments.GET(request("GET", undefined, query(env.id), { "X-Studio-Workspace": otherId }))).status).toBe(404);
  expect((await manual(request("POST", template, "", scope(env.id)))).status).toBe(404);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("blocks missing, disabled, unconfigured, off-origin and URL secret substitutions before fetch", async () => {
  const env = await create([{ name: "baseUrl", type: "text", value: "https://external.example.test", enabled: true },
    { name: "paused", type: "text", value: "off", enabled: false }, { name: "unset", type: "secret", enabled: true },
    { name: "token", type: "secret", value: originalSecret, enabled: true }]);
  for (const [input, expected] of [
    [{ ...template, url: "{{baseUrl}}/api/register" }, "must target"], [{ ...template, url: `${sandbox}/{{paused}}` }, "disabled"],
    [{ ...template, url: `${sandbox}/{{missing}}` }, "missing"], [{ ...template, url: `${sandbox}/{{token}}` }, "cannot be used"],
    [{ ...template, url: `${sandbox}/`, headers: { example: "{{unset}}" } }, "Set a value"],
  ] as const) {
    const reply = await manual(request("POST", input, "", scope(env.id)));
    expect(reply.status).toBe(400);
    expect((await reply.json()).message).toContain(expected);
  }
  expect(fetch).not.toHaveBeenCalled();
});

test("fails closed on missing encryption configuration and generates previews without decrypting secrets", async () => {
  const env = await create();
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", "");
  expect((await environments.POST(request("POST", { projectId, name: "No key", variables: [{ name: "key", type: "secret", enabled: true, value: originalSecret }] }))).status).toBe(503);
  const config = { request: template, successStatus: 201, fields: [{ field: "message", invalidStatus: 400, required: true }] };
  db.workspaceMember.findUnique.mockResolvedValue(membership("VIEWER"));
  const preview = await generate(request("POST", config, "", scope(env.id)));
  expect(preview.status).toBe(200);
  expect((await preview.json()).tests).toHaveLength(2);
  db.workspaceMember.findUnique.mockResolvedValue(membership("OWNER"));
  expect((await manual(request("POST", template, "", scope(env.id)))).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});

test("rejects an invalid resolved DELETE URL before executing a supported saved template", async () => {
  const env = await create([{ name: "baseUrl", type: "text", value: "without-an-origin", enabled: true }]);
  const reply = await manual(request("POST", { method: "DELETE", url: "{{baseUrl}}/v1/resource" }, "", scope(env.id)));
  expect(reply.status).toBe(400);
  expect((await reply.json()).message).toContain("valid absolute API URL");
  expect(fetch).not.toHaveBeenCalled();
});

test("resolves the selected environment for suite and response assertions while masking echoed secrets", async () => {
  const env = await create();
  vi.mocked(fetch).mockImplementation(async (outbound) => Response.json({ echo: (await (outbound as Request).json()).message }, { status: 201 }));
  const config = { request: template, successStatus: 201, fields: [] };
  const suite = await (await run(request("POST", { config }, "", scope(env.id)))).json();
  expect(suite.summary).toMatchObject({ total: 1, passed: 1 });
  expect(JSON.stringify(suite)).not.toContain(originalSecret);
  const response = await (await assertResponse(request("POST", { request: template, assertions: [{ type: "status", expected: 201 }] }, "", scope(env.id)))).json();
  expect(response.result).toMatchObject({ status: "PASS", response: { body: { echo: "[redacted]" } } });
});
