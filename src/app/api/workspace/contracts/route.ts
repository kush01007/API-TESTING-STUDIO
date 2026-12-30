/** Purpose: Authorizes contract reads, explicit mutations and bounded specification imports. */

import { createHash } from "node:crypto";
import { workspaceResourceResponse, workspaceResponse } from "@/features/workspace/workspace-route";
import { idOf, object, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { readJson, jsonResponse } from "@/lib/http";
import { parseContract } from "@/lib/imports/contract";
import { MAX_OPENAPI_BYTES } from "@/lib/imports/openApiParser";
import { contractCatalog, contractDetail, contractImport, updateContract } from "@/services/contracts";
import { contractReport } from "@/services/contract-report";
import { githubSession, repositoryAction } from "@/services/github-source";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return workspaceResourceResponse(request, async (tx, access) => {
    const projectId = idOf(params.get("project")), id = optionalId(params.get("contract"));
    if (params.has("run")) {
      const run = await tx.testRun.findFirst({ where: { projectId, project: { workspaceId: access.id }, id: idOf(params.get("run")) },
        select: { contractChecks: { select: { status: true, operation: true, position: true, issues: true, version: {
          select: { label: true, number: true, contract: { select: { id: true, name: true } } },
        } } } } });
      if (!run) throw workspaceNotFound();
      return run.contractChecks;
    }
    if (!id) return contractCatalog(tx, access.id, projectId);
    const data = await contractDetail(tx, access.id, projectId, id, params);
    return params.has("format") ? contractReport(data, params.get("format")) : data;
  });
}

const importing = new Set<string>();
export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const workspace = idOf(request.headers.get(workspaceHeader) ?? user.id);
    const input = await readJson(request, MAX_OPENAPI_BYTES * 6 + 8192);
    if (!input.ok) throw jsonResponse({ message: input.message }, input.status);
    const data = object(input.value), projectId = idOf(data.projectId);
    if (data.action !== "preview" && data.action !== "import") {
      return inWorkspace(workspace, user.id, "edit", (tx, access) => updateContract(tx, access, projectId, data));
    }
    if (importing.has(user.id) || importing.size >= 4) throw jsonResponse({ message: "Contract analysis is busy. Try again shortly." }, 429);
    importing.add(user.id);
    try {
      await inWorkspace(workspace, user.id, "edit", async (tx) => {
        if (!await tx.project.findFirst({ where: { id: projectId, workspaceId: workspace }, select: { id: true } })) throw workspaceNotFound();
      }, false);
      let source = data.source;
      let provenance: { source: string; revision?: string } = { source: typeof data.file === "string" ? data.file.slice(0, 200) : "Pasted specification" };
      if (data.github) {
        const { repository, branch, path, revision } = object(data.github);
        const { token } = await githubSession(user.id, workspace);
        const result = await repositoryAction({ action: "files", contract: true, repository, branch, paths: [path], revision }, token, request.signal);
        if (!("files" in result) || result.files?.length !== 1) throw new WorkspaceInputError("Choose a repository specification.");
        source = result.files[0].text;
        provenance = { source: (repository + "@" + branch + "/" + path).slice(0, 500), revision: result.revision };
      }
      if (typeof source !== "string" || data.format !== "json" && data.format !== "yaml") throw new WorkspaceInputError("Choose an OpenAPI JSON or YAML specification.");
      const digest = createHash("sha256").update(source).digest("hex");
      if (data.action === "import" && data.digest !== digest) throw new WorkspaceInputError("The specification changed. Review it again.");
      let parsed;
      try { parsed = parseContract(source, data.format); }
      catch (error) { throw new WorkspaceInputError(error instanceof Error ? error.message.slice(0, 400) : "Invalid OpenAPI specification."); }
      if (request.signal.aborted) throw jsonResponse({ message: "Analysis cancelled." }, 499);
      const result = await inWorkspace(workspace, user.id, "edit", (tx, access) => contractImport(tx, access, projectId, data, parsed, provenance), data.action === "import");
      return { ...result, digest };
    } finally { importing.delete(user.id); }
  });
}
