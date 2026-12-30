/** Purpose: Keeps generated tests and regression evidence bound to a single open request instance. */

import { useMemo, useState } from "react";
import { requestAuth } from "@/features/playground/playground-auth";
import dynamic from "next/dynamic";
import { REGRESSION_EXAMPLE_URL } from "@/features/playground/playground-regression";
import { buildRequestDraft, registrationUrl } from "@/features/playground/request-draft";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { replyIsStale, requestEvidenceKey, type RequestTab } from "./request-tabs";

const PlaygroundTests = dynamic(() => import("./testing-view").then((module) => module.PlaygroundTests));
const PlaygroundRegression = dynamic(() => import("./regression-view").then((module) => module.PlaygroundRegression));

export type RequestTool = "request" | "assertions" | "tests" | "regression";

export function isRequestTool(view: string): view is RequestTool {
  return view === "request" || view === "assertions" || view === "tests" || view === "regression";
}

export function WorkbenchRequestTools({ tab, view, workspaceId, environment, environmentKey, ready, readOnly, sandboxAvailable, onLoadExample, onAccessError, onImported, aiEntry }: {
  tab: RequestTab; view?: RequestTool; workspaceId: string; environment?: EnvironmentScope; environmentKey: string; ready: boolean;
  readOnly: boolean; sandboxAvailable: boolean; onLoadExample: () => boolean; onAccessError: (status: number) => void;
  onImported?: () => void;
  aiEntry?: number;
}) {
  const { draft } = tab;
  const [visited, setVisited] = useState({ tests: false, regression: false });
  const testing = view === "tests" || view === "assertions";
  const regression = view === "regression";
  if (testing && !visited.tests || regression && !visited.regression) {
    setVisited({ tests: visited.tests || testing, regression: visited.regression || regression });
  }
  const scopeKey = JSON.stringify([workspaceId, tab.projectId, environmentKey]);
  const key = requestEvidenceKey(tab, scopeKey);
  const revision = useMemo(() => ({ key, reply: tab.reply }), [key, tab.reply]);
  const mode = draft.advanced?.mode ?? "json";
  const bodyText = draft.method === "GET" || draft.method === "HEAD" || mode !== "json" ? "" : draft.bodyText;
  const response = ready && !replyIsStale(tab, environmentKey) && tab.reply?.result.kind === "response" ? tab.reply.result : undefined;
  const build = () => buildRequestDraft(draft);
  return <>
    {(testing || visited.tests) && <div className="dp-tool-host dp-integrated-tool" hidden={view !== "tests" && view !== "assertions"}>
      <PlaygroundTests assertionsView={view === "assertions"} buildRequest={build} bodyMode={mode} bodyText={bodyText} requestKey={key} imported={tab.imported} auth={requestAuth(draft.auth)} aiEntry={aiEntry}
        registrationDefaults={!tab.imported && draft.method === "POST" && draft.url.trim().split(/[?#]/, 1)[0] === registrationUrl}
        workspaceId={workspaceId} projectId={tab.projectId} requestId={tab.savedId} environment={environment} environmentReady={ready} readOnly={readOnly}
        onAccessError={onAccessError} response={response} onImported={onImported} />
    </div>}
    {(regression || visited.regression) && <div className="dp-tool-host dp-integrated-tool" hidden={view !== "regression"}>
      <PlaygroundRegression buildRequest={build} response={response} revision={revision} sandboxAvailable={sandboxAvailable}
        exampleLoaded={draft.method === "GET" && draft.url.trim() === REGRESSION_EXAMPLE_URL} onLoadExample={onLoadExample}
        workspaceId={workspaceId} projectId={tab.projectId} requestId={tab.savedId} environment={environment} scopeKey={scopeKey} readOnly={readOnly || !ready} onAccessError={onAccessError} />
    </div>}
  </>;
}
