/** Purpose: Requests a scoped configuration preview without sending an outbound API request. */

import { useEffect, useState } from "react";
import { playgroundHeaders } from "@/features/playground/playground-request-client";
import { buildRequestDraft, type RequestDraft } from "@/features/playground/request-draft";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import type { RequestInspection } from "@/engine/types/response.types";
import { Button, LoadingState, Notice } from "@/features/playground/workspace-controls";
import { Dialog } from "./controls";
import { useAgent } from "./local-agents";
import { pathParameters } from "./request-panel-data";
import { InspectionDetails } from "./response-panel";

export function RequestInspector({ draft, workspaceId, environment, close }: {
  draft: RequestDraft; workspaceId?: string; environment?: EnvironmentScope; close: () => void;
}) {
  const agent = useAgent();
  const device = agent?.local ? agent.selection : undefined;
  const targetProject = agent?.headers["x-studio-history-project"];
  const [refresh, setRefresh] = useState(0);
  const [answer, setAnswer] = useState<{ inspection?: RequestInspection; message?: string; variables?: RequestInspection["variables"] }>();
  const project = environment?.projectId;
  const environmentId = environment?.environmentId;
  const revision = environment?.revision;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const config = buildRequestDraft(draft);
        const reply = await fetch("/api/playground/inspect", {
          method: "POST", body: JSON.stringify(config), signal: controller.signal,
          headers: { ...playgroundHeaders(workspaceId, project && environmentId ? { projectId: project, environmentId, revision } : undefined), ...(device && { "x-studio-device": device, "x-studio-history-project": targetProject ?? "" }) },
        });
        const data = await reply.json();
        if (!controller.signal.aborted) setAnswer(data);
      } catch (error) {
        if (!controller.signal.aborted) setAnswer({ message: error instanceof Error ? error.message : "Could not prepare this request." });
      }
    }
    void load();
    return () => controller.abort();
  }, [draft, workspaceId, project, environmentId, revision, refresh, device, targetProject]);

  return <Dialog title="Resolved request" description="Configuration preview only. No API request was sent. Values that contain credentials are redacted."
    close={close} restoreFocus>
    {!answer && <LoadingState>Preparing configuration…</LoadingState>}
    {answer?.inspection && <InspectionDetails inspection={answer.inspection} pathNames={pathParameters(draft.url)} />}
    {answer?.message && <Notice tone="error">{answer.message}</Notice>}
    {answer?.variables?.length ? <ul className="dp-help-line">
      {answer.variables.map(({ name, state }) => <li key={name}><code>{name}</code> · {state}</li>)}
    </ul> : null}
    <div className="dp-dialog-actions">
      {answer?.message && <Button onClick={() => { setAnswer(undefined); setRefresh((value) => value + 1); }}>Retry preview</Button>}
      <Button onClick={close}>Done</Button>
    </div>
  </Dialog>;
}
