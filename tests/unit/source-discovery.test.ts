/** Purpose: Checks static framework recognition, source boundaries, native conversion and repository isolation. */

import { test, expect, vi } from "vitest";
import { crc32, deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { discover, allowedSource } from "@/engine/discovery/source";
import { readArchive } from "@/lib/imports/source-archive";
import { nativeDraft, suggestedCases, reviewOf, fingerprint } from "@/features/workspace/source-review";
import { compareSource, conflicts, analyzeSource } from "@/services/source-discovery";
import { repositoryAction, startGithub, finishGithub, githubSession, disconnectGithub } from "@/services/github-source";

vi.mock("server-only", () => ({}));
const jar = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (key: string) => jar.get(key), set: (key: string, value: string) => jar.set(key, { value }), delete: (key: string) => jar.delete(key),
}) }));
vi.mock("@/lib/auth", () => ({ currentSessionToken: async () => "fixture-session" }));
const fixtures = [
  ["Express", "app.ts", "import express from 'express';\napp.get('/users/:id', getUser)", "GET", "/users/{id}"],
  ["Next.js", "app/api/[id]/route.ts", "export async function GET() {}", "GET", "/api/{id}"],
  ["NestJS", "users.ts", "@Controller('users')\n@Get(':id')", "GET", "/users/{id}"],
  ["Fastify", "api.js", "const server = fastify()\nserver.post('/orders', create)", "POST", "/orders"],
  ["FastAPI", "main.py", "from fastapi import APIRouter\nrouter = APIRouter(prefix='/v1')\n@router.post('/users', status_code=201)", "POST", "/v1/users"],
  ["Flask", "api.py", "from flask import Flask\n@app.route('/orders/<int:id>', methods=['DELETE'])", "DELETE", "/orders/{id}"],
  ["Django", "urls.py", "from django.urls import path\nurlpatterns = [path('items/', views.items)]\ndef items(request):\n    if request.method == 'GET': pass", "GET", "/items"],
  ["Spring Boot", "Api.java", "@RestController\n@RequestMapping('/api')\n@GetMapping('/orders/{id}')", "GET", "/api/orders/{id}"],
  ["ASP.NET Core", "Program.cs", "app.MapPut(\"/orders/{id:int}\", update);", "PUT", "/orders/{id}"],
  ["Laravel", "api.php", "Route::post('/orders', [OrderController::class, 'store']);", "POST", "/orders"],
  ["Gin", "main.go", "import \"github.com/gin-gonic/gin\"\nv1 := r.Group(\"/v1\")\nv1.GET(\"/items/:id\", list)", "GET", "/v1/items/{id}"],
];
test.each(fixtures)("discovers %s static registration", (framework, path, text, method, expected) => {
  expect(discover([{ path, text }]).endpoints[0]).toMatchObject({ framework, method, path: expected });
});

test("resolves nested prefixes and named handlers, excludes comments and flags dynamic paths", () => {
  const scan = discover([
    { path: "app.ts", text: "import users from './users'\napp.use('/api', users)" },
    { path: "users.ts", text: "const router = express.Router()\n// router.get('/hidden', foo)\nrouter.post('/users', requireAuth, create)\nrouter.get(prefix + '/x', get)" },
    { path: "controller.ts", text: "function create(req: CreateUser) { return res.status(201).json(req.body) }" },
    { path: "schema.ts", text: "const CreateUser = z.object({\n  email: z.string().email(),\n  age: z.number().min(18)\n})" },
  ]);
  expect(scan.endpoints).toHaveLength(1);
  expect(scan.endpoints[0]).toMatchObject({ path: "/api/users", auth: true, statuses: [201], fields: [{ name: "email", email: true }, { name: "age", min: 18 }] });
  expect(scan.warnings[0]).toMatch(/Dynamic/);
});

test("compares changed contracts, retains affected suite links and converts reviewed drafts", () => {
  const endpoint = discover([{ path: "source.ts", text: "app.post('/items/:id', (req, res) => res.status(201).json(req.body))" }]).endpoints[0];
  endpoint.fields = [{ name: "age", required: true, type: "number", min: 1, max: 10 }];
  const review = { ...reviewOf(endpoint), params: { id: "123" }, invalid: "400" };
  const { draft } = nativeDraft(review, "{{baseUrl}}");
  expect(draft.url).toBe("{{baseUrl}}/items/{id}");
  expect(suggestedCases(review, "{{baseUrl}}").map((test) => test.name)).toEqual(expect.arrayContaining(["Invalid data type: age", "Below minimum: age"]));
  const row = { id: "old", name: "Old request", key: "POST /items/{id}", hash: createHash("sha256").update(fingerprint(endpoint)).digest("hex"), suites: ["Existing tests"] };
  expect(compareSource([endpoint], [row])[0].status).toBe("Unchanged");
  expect(compareSource([{ ...endpoint, fields: [] }], [row])[0]).toMatchObject({ status: "Modified", suites: row.suites });
  expect(compareSource([], [row])[0].status).toBe("Removed");
  expect(conflicts([{ name: "A", url: draft.url, method: "POST" }], "B", "POST", draft.url)).toBe(true);
  expect(() => nativeDraft(review, "https://user:pass@example.test")).toThrow();
  expect(() => analyzeSource({ source: "test", files: [{ path: ".env", text: "secret" }] })).toThrow();
});

function archive(path: string, mode = 0x81a4, text = "app.get('/health', handler)") {
  const name = Buffer.from(path), raw = Buffer.from(text), compressed = deflateRawSync(raw);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(raw), 14);
  local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50); local.copy(central, 6, 4, 30); central.writeUInt32LE(mode * 65536, 38);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(local.length + name.length + compressed.length, 16);
  return Buffer.concat([local, name, compressed, central, name, end]);
}
test("rejects traversal, symlinks, oversized expansion, forged checksums and excluded files", () => {
  expect(readArchive(archive("api.ts"))[0].path).toBe("api.ts");
  expect(() => readArchive(archive("../api.ts"))).toThrow();
  expect(() => readArchive(archive("api.ts", 0xa1ff))).toThrow();
  expect(() => readArchive(archive("api.ts", 0x81a4, "a".repeat(200000)))).toThrow();
  const bad = archive("api.ts"); bad[bad.length - 22 - 46 - 6 + 16] ^= 1;
  expect(() => readArchive(bad)).toThrow();
  for (const path of [".git/a.ts", "node_modules/a.ts", "dist/a.js", "secrets.ts", ".env", "private-key.py"]) expect(allowedSource(path)).toBe(false);
});

test("pins GitHub reads to an authorized revision, excludes symlinks and blocks arbitrary destinations", async () => {
  const sha = "1".repeat(40);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ commit: { sha } }))
    .mockResolvedValueOnce(Response.json({ tree: [{ type: "blob", mode: "120000", path: "link.ts", size: 5 }, { type: "blob", mode: "100644", path: "api.ts", size: 5 }] }));
  const signal = new AbortController().signal;
  const input = { action: "tree", repository: "example/api", branch: "main" };
  await expect(repositoryAction(input, "fixture", signal, fetcher)).resolves.toMatchObject({ paths: ["api.ts"], revision: sha });
  expect(fetcher.mock.calls.every(([url, init]) => String(url).startsWith("https://api.github.com/") && init?.redirect === "error")).toBe(true);
  await expect(repositoryAction({ ...input, repository: "https://evil.test" }, undefined, signal, fetcher)).rejects.toThrow();
  fetcher.mockResolvedValueOnce(Response.json({ commit: { sha } }));
  await expect(repositoryAction({ ...input, action: "files", revision: "2".repeat(40) }, "fixture", signal, fetcher)).rejects.toMatchObject({ status: 409 });
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(repositoryAction(input, "fixture", signal, fetcher)).rejects.toMatchObject({ status: 403 });
})

test("binds GitHub App authorization to the account, workspace and one-use challenge", async () => {
  vi.stubEnv("GITHUB_APP_CLIENT_ID", "fixture-app");
  vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "fixture-secret");
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("APP_URL", "http://localhost:3000");
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ access_token: "ghu_fixture", expires_in: 100 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const { url } = await startGithub("user", "workspace", "project");
    const params = new URL(url).searchParams;
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.has("scope")).toBe(false);
    const state = params.get("state")!;
    expect((await finishGithub("user", "workspace", state, "code")).status).toBe(303);
    expect((await githubSession("other", "workspace")).token).toBeUndefined();
    expect((await githubSession("user", "other")).token).toBeUndefined();
    expect((await githubSession("user", "workspace")).token).toBe("ghu_fixture");
    expect(JSON.stringify([...jar.values()])).not.toContain("ghu_fixture");
    await expect(finishGithub("user", "workspace", state, "code")).rejects.toMatchObject({ status: 403 });
    expect(await disconnectGithub("user", "workspace")).toMatchObject({ revoked: true });
    expect((await githubSession("user", "workspace")).token).toBeUndefined();
  } finally { jar.clear(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
});

test("downloads only selected regular files and handles rate limits", async () => {
  const sha = "a".repeat(40), blob = "b".repeat(40);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ commit: { sha } }))
    .mockResolvedValueOnce(Response.json({ tree: [{ type: "blob", mode: "100644", path: "src/api.ts", size: 5, sha: blob }] }))
    .mockResolvedValueOnce(Response.json({ encoding: "base64", sha: blob, content: Buffer.from("hello").toString("base64") }));
  const data = { action: "files", repository: "example/private", branch: "main", directory: "src", revision: sha, paths: ["src/api.ts"] };
  const signal = new AbortController().signal;
  await expect(repositoryAction(data, "fixture", signal, fetcher)).resolves.toEqual({ files: [{ path: "src/api.ts", text: "hello" }], revision: sha });
  expect(fetcher.mock.calls[2][0]).toBe("https://api.github.com/repos/example/private/git/blobs/" + blob);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }));
  await expect(repositoryAction(data, "fixture", signal, fetcher)).rejects.toMatchObject({ status: 429 });
});
