/** Purpose: Exposes scoped AI settings, generation and explicit review actions to Workbench. */

import { providerFor, platformProvider, AiProviderError, isFree } from "@/ai/client";
import { workspaceResponse, workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, object } from "@/features/workspace/workspace-data";
import { jsonResponse, readJson } from "@/lib/http";
import { aiDrafts, acceptAi, generateAi } from "@/services/ai-generation";
import { aiEnabled, aiSettings, limitAiAttempts, changeAiSettings, testAiConnection } from "@/services/ai-settings";
import { inWorkspace } from "@/services/workspace-access";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.has("project")) return workspaceResponse(request, (actor) =>
    aiDrafts(idOf(request.headers.get(workspaceHeader)), idOf(params.get("project")), actor.id));
  if (params.has("models")) return workspaceResponse(request, async (actor) => {
    const id = idOf(request.headers.get(workspaceHeader));
    await inWorkspace(id, actor.id, "admin", async () => {}, false);
    if (!aiEnabled()) return jsonResponse({ message: "AI is disabled on this deployment." }, 409);
    const name = params.get("provider") ?? platformProvider();
    if (name !== "openrouter" && name !== "sandbase") return jsonResponse({ message: "Choose a supported provider." }, 400);
    try { return { models: (await providerFor(name).models(request.signal)).map((model) => ({ id: model.id, free: isFree(model) })) }; }
    catch (error) { if (error instanceof AiProviderError) return jsonResponse({ message: error.message }, error.status); throw error; }
  });
  return workspaceResourceResponse(request, (tx, access) => aiSettings(tx, access));
}

export function POST(request: Request) {
  return workspaceResponse(request, async (actor) => {
    const workspaceId = idOf(request.headers.get(workspaceHeader));
    const input = await readJson(request, 384 * 1024);
    if (!input.ok) return jsonResponse({ message: input.message }, input.status);
    const data = object(input.value);
    try {
      if (data.action === "settings") return await changeAiSettings(workspaceId, actor.id, data, request.signal);
      if (data.action === "connection") return await testAiConnection(workspaceId, actor.id, request.signal);
      const projectId = idOf(data.projectId);
      if (data.action === "generate") await limitAiAttempts(workspaceId, actor.id);
      return data.action === "generate" ? await generateAi(workspaceId, projectId, actor.id, data, request.signal) :
        await acceptAi(workspaceId, projectId, actor.id, data);
    } catch (error) {
      if (error instanceof AiProviderError) return jsonResponse({ message: error.message }, error.status);
      throw error;
    }
  });
}
