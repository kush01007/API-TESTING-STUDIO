/** Purpose: Provides the stable bearer-authenticated automation catalog, job and report endpoints. */

import { authenticateCi } from "@/services/ci-credentials";
import { cancelCiJob, ciReady, discoverCi, readCiJob, submitCi } from "@/services/ci-jobs";
import { ciJUnit } from "@/services/ci-report";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse, readJson } from "@/lib/http";
import { getAutomation } from "@/services/automation.service";
import { workspaceDb } from "@/lib/db";
import { contractCatalog, contractComparison, contractGates } from "@/services/contracts";

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    const method = request.method;
    const token = await authenticateCi(request);
    if (method === "GET" && path.length === 1 && path[0] === "health") {
      const ready = await ciReady(token.workspaceId);
      return jsonResponse({ ready }, ready ? 200 : 503);
    }
    if (method === "GET" && path.length === 1 && path[0] === "auth") {
      return jsonResponse({ name: token.name, permission: token.permission, workspaceId: token.workspaceId,
        projectId: token.projectId, expiresAt: token.expiresAt, type: token.ownerId ? "personal" : "workspace" });
    }
    if (method === "GET" && path.length === 1 && path[0] === "catalog") return jsonResponse(await discoverCi(token));
    if (method === "GET" && path[0] === "contracts") {
      const db = workspaceDb();
      if (path.length === 1) return jsonResponse(await contractCatalog(db, token.workspaceId, token.projectId));
      if (path.length === 2 && path[1] === "gates") return jsonResponse(await contractGates(db, token.workspaceId, token.projectId, true));
      if (path.length === 3 && path[2] === "compare") {
        const query = new URL(request.url).searchParams;
        const number = (key: string) => {
          const value = query.get(key);
          if (!value) return undefined;
          if (!/^[1-9]\d?$/.test(value)) throw new WorkspaceInputError("Choose a saved version number.");
          return Number(value);
        };
        const result = await contractComparison(db, token.workspaceId, token.projectId, idOf(path[1]), number("from"), number("to"));
        return jsonResponse({ ...result, changes: result.changes.map(({ operation, severity, path, reason, rule }) => ({ operation, severity, path, reason, rule })) });
      }
    }
    if (method === "GET" && path.length === 3 && path[0] === "catalog" && path[1] === "cases") {
      const { definition } = await getAutomation(workspaceDb(), token.workspaceId, token.projectId, "suites", idOf(path[2]), false);
      return jsonResponse("cases" in definition ? [...(definition.generated ?? []), ...(definition.cases ?? [])].map(({ id, name }) => ({ id, name })) : []);
    }
    if (path[0] === "executions") {
      if (method === "POST" && path.length === 1) {
        const input = await readJson(request, 24 * 1024);
        return input.ok ? jsonResponse(await submitCi(token, idOf(request.headers.get("idempotency-key")), input.value), 202)
          : jsonResponse({ message: input.message }, input.status);
      }
      const id = idOf(path[1]);
      if (method === "GET" && path.length === 2) return jsonResponse(await readCiJob(token, id));
      if (method === "POST" && path.length === 3 && path[2] === "cancel") return jsonResponse(await cancelCiJob(token, id), 202);
      if (method === "GET" && path.length === 4 && path[2] === "reports" && ["json", "junit"].includes(path[3])) {
        const job = await readCiJob(token, id);
        if (!job.finishedAt) return jsonResponse({ message: "Reports are available after execution finishes." }, 409);
        if (path[3] === "json") return jsonResponse(job, 200, { "Content-Disposition": `attachment; filename="${id}.json"` });
        return new Response(ciJUnit(job), { headers: { "Cache-Control": "no-store", "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${id}.xml"` } });
      }
    }
    return jsonResponse({ message: "This automation resource was not found." }, 404);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return jsonResponse({ message: error.message }, 400);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025") {
      return jsonResponse({ message: "The saved definition was not found." }, 404);
    }
    return jsonResponse({ message: "The automation service is unavailable." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
