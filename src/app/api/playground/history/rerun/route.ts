/** Purpose: Replays authorized archived inputs through the current hosted execution policy. */

import { POST as execute } from "@/app/api/playground/request/route";
import { POST as assertResponse } from "@/app/api/playground/tests/assert/route";
import { POST as test } from "@/app/api/playground/tests/run/route";
import { POST as workflow } from "@/app/api/playground/workflows/run/route";
import { POST as regression } from "@/app/api/playground/regression/route";
import { readPlaygroundExecution, playgroundJson } from "@/features/playground/playground-server";
import { environmentHeader, environmentRevisionHeader, projectHeader } from "@/features/workspace/environment-data";
import { executionHeader, historyProjectHeader, historyRequestHeader } from "@/features/workspace/history-data";
import { idOf, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { setReplaySource, type ReplayPlan } from "@/services/execution-history";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";

const runners = { request: execute, assert: assertResponse, suite: test, workflow, regression };

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, 1024);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { workspaceId, userId, data } = input.value;
  try {
    if (!workspaceId) throw workspaceNotFound();
    const id = idOf(object(data).id);
    const row = await inWorkspace(workspaceId, userId, "edit", (tx) => tx.testRun.findUnique({
      where: { id, project: { workspaceId } }, select: {
        id: true, projectId: true, requestId: true, suiteId: true, workflowId: true, baselineId: true, definitionRevision: true,
        name: true, environmentRevision: true, replay: true, replayUnavailable: true,
        environment: { select: { id: true, projectId: true, updatedAt: true } },
      },
    }), false);
    if (!row) throw workspaceNotFound();
    if (row.environmentRevision && !row.environment || row.environment && row.environment.projectId !== row.projectId) {
      return playgroundJson({ message: "The historical environment has been removed or is unavailable." }, 409);
    }
    const replay = row.replay as ReplayPlan | null;
    if (!replay || !Object.hasOwn(runners, replay.type)) return playgroundJson({ message: row.replayUnavailable ?? "A reusable historical configuration is unavailable." }, 409);
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.set(executionHeader, idOf(headers.get(executionHeader)));
    headers.set(historyProjectHeader, row.projectId);
    headers.set("x-studio-capture", "1");
    headers.delete(historyRequestHeader);
    if (row.requestId) headers.set(historyRequestHeader, row.requestId);
    headers.set(projectHeader, row.projectId);
    headers.delete(environmentHeader);
    headers.delete(environmentRevisionHeader);
    if (row.environment) {
      headers.set(environmentHeader, row.environment.id);
      headers.set(environmentRevisionHeader, row.environment.updatedAt.toISOString());
    }
    const replayRequest = new Request(request.url, { method: "POST", headers,
      body: JSON.stringify(replay.body), signal: request.signal });
    const definitionId = row.suiteId ?? row.workflowId ?? row.baselineId;
    setReplaySource(replayRequest, row.id, definitionId ? {
      id: definitionId, kind: row.suiteId ? "suites" : row.workflowId ? "workflows" : "baselines", projectId: row.projectId,
      requestId: row.requestId, revision: row.definitionRevision ?? undefined, name: row.name ?? undefined,
    } : undefined);
    return await runners[replay.type](replayRequest);
  } catch (error) {
    if (error instanceof Response) return error;
    return playgroundJson({ message: error instanceof WorkspaceInputError ? error.message : "The historical configuration could not be run." },
      error instanceof WorkspaceInputError ? 400 : 503);
  }
}
