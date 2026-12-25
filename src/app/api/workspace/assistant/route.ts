/** Purpose: Exposes private Assistant history, scoped attachments and verified response streams. */

import { AiProviderError } from "@/ai/client";
import { workspaceResponse } from "@/features/workspace/workspace-route";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse, readJson } from "@/lib/http";
import { limitAiAttempts } from "@/services/ai-settings";
import { mutateAssistant, readAssistant, sendAssistant } from "@/services/assistant";

function scopeOf(request: Request, projectId: unknown, actorId: string) {
  return { workspaceId: idOf(request.headers.get(workspaceHeader)), projectId: idOf(projectId), actorId };
}

export function GET(request: Request) {
  return workspaceResponse(request, async ({ id }) => {
    const params = new URL(request.url).searchParams;
    return readAssistant(scopeOf(request, params.get("project"), id), params, request.signal);
  });
}

function events(request: Request, scope: ReturnType<typeof scopeOf>, data: Record<string, unknown>) {
  const local = new AbortController();
  const signal = AbortSignal.any([request.signal, local.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (value: unknown) => {
        if (!signal.aborted) {
          try { controller.enqueue(encoder.encode(JSON.stringify(value) + "\n")); }
          catch { local.abort(); }
        }
      };
      let last = 0;
      async function run() {
        try {
          write({ type: "progress", stage: "Preparing authorized context" });
          let lastPreview = "";
          const chat = await sendAssistant(scope, data, signal, (characters) => {
            const now = Date.now();
            if (now - last < 160) return;
            last = now;
            write({ type: "progress", stage: "Receiving and checking the model response", characters });
          }, (text) => {
            const append = text.startsWith(lastPreview);
            write({ type: "preview", text: append ? text.slice(lastPreview.length) : text, append });
            lastPreview = text;
          });
          write({ type: "result", chat });
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof Response) {
            const payload = await error.json().catch(() => ({}));
            write({ type: "error", message: payload.message ?? "The Assistant request was rejected.", status: error.status });
          } else if (error instanceof AiProviderError || error instanceof WorkspaceInputError) {
            write({ type: "error", message: error.message, status: error instanceof AiProviderError ? error.status : 400 });
          } else write({ type: "error", message: "The Assistant could not complete the request.", status: 503 });
        } finally {
          try { controller.close(); } catch { /* The browser cancelled the stream. */ }
        }
      }
      void run();
    },
    cancel() { local.abort(); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no" } });
}

export function POST(request: Request) {
  return workspaceResponse(request, async ({ id }) => {
    const input = await readJson(request, 192 * 1024);
    if (!input.ok) return jsonResponse({ message: input.message }, input.status);
    const data = object(input.value);
    const scope = scopeOf(request, data.projectId, id);
    if (data.action === "send") {
      await limitAiAttempts(scope.workspaceId, id);
      if (typeof data.consent !== "string") return jsonResponse({ message: "Approve the context disclosure before sending." }, 400);
      return events(request, scope, data);
    }
    return mutateAssistant(scope, data);
  });
}
