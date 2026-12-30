/** Purpose: Serves authorized project coverage, selected-run diagnosis and reviewable test proposals. */

import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { idOf } from "@/features/workspace/workspace-data";
import { coverageDashboard, coverageScope, runDiagnosis } from "@/services/coverage";
import { coverageProposal } from "@/services/coverage-proposal";
import { coverageReport } from "@/services/coverage-report";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return workspaceResourceResponse(request, async (tx, access) => {
    if (params.has("run")) return runDiagnosis(tx, access.id, idOf(params.get("project")), idOf(params.get("run")));
    const data = await coverageDashboard(tx, access.id, coverageScope(params));
    return params.has("format") ? coverageReport(data, params) : data;
  });
}

export function POST(request: Request) {
  return workspaceResourceResponse(request, (tx, access, data) => coverageProposal(tx, access, data));
}
