/** Purpose: Accepts outbound agent messages independently of browser and CI authentication. */
import { workspaceEnabled } from "@/lib/env";
import { jsonResponse, readJson } from "@/lib/http";
import { agentMessage } from "@/services/local-agents";
import { observedResponse } from "@/lib/operations";

export function POST(request: Request) {
  return observedResponse("agent", () => handle(request));
}

async function handle(request: Request) {
  if (!workspaceEnabled()) return jsonResponse({ message: "Workspace storage unavailable." }, 503);
  const token = /^Bearer studio_agent_([\w-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return jsonResponse({ message: "Device credential required." }, 401);
  const input = await readJson(request, 512 * 1024);
  if (!input.ok) return jsonResponse({ message: input.message }, input.status);
  if (!input.value || typeof input.value !== "object" || Array.isArray(input.value)) return jsonResponse({ message: "Invalid device message." }, 400);
  try { return jsonResponse(await agentMessage(token, input.value as Record<string, unknown>)); }
  catch (error) {
    return error instanceof Response ? error : jsonResponse({ message: "Local Agent could not complete the operation." }, 503);
  }
}
