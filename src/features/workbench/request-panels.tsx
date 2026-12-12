/** Purpose: Renders real request configuration and response inspection in the approved split layout. */

import { useId, type CSSProperties } from "react";
import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react";
import { RequestAuthEditor } from "@/features/playground/playground-auth";
import { supportsRequestBody } from "@/features/playground/playground-config";
import { JsonEditor } from "@/features/playground/workspace-code";
import { Button, Tabs, TabPanel } from "@/features/playground/workspace-controls";
import { KeyValueEditor } from "@/features/playground/request-rows";
import { WorkspaceResponse } from "@/features/playground/workspace-response";
import type { DraftField, RequestDraft } from "@/features/playground/request-draft";
import type { RequestSection, RequestTab, ResponseSection } from "./request-tabs";
import { Divider } from "./controls";

export type PanelLayout = "split" | "request-max" | "response-max" | "request-collapsed" | "response-collapsed";
export const requestSections = [["headers", "Headers"], ["params", "Params"], ["body", "Body"], ["auth", "Auth"]] as const;
export type EditorIssue = { field?: DraftField; message: string };

export function RequestPanels({ tab, update, issue, split, setSplit, layout, setLayout, busy, canSend, stale, readonly, selectRequest, selectResponse }: {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; issue?: EditorIssue;
  split: number; setSplit: (value: number) => void; layout: PanelLayout; setLayout: (value: PanelLayout) => void;
  selectRequest: (section: RequestSection) => void; selectResponse: (section: ResponseSection) => void;
  busy: boolean; canSend: boolean; stale: boolean; readonly: boolean;
}) {
  const group = useId();
  const { draft } = tab;
  const bodyAllowed = supportsRequestBody(draft.method);
  const section = tab.requestSection ?? (bodyAllowed && draft.bodyText ? "body" : "headers");
  const panelActions = (name: "request" | "response") => {
    const collapsed = layout === `${name}-collapsed`;
    const maximized = layout === `${name}-max`;
    return <div className="dp-panel-actions">
      <Button variant="quiet" aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`} title={collapsed ? `Expand ${name}` : `Collapse ${name}`}
        onClick={() => setLayout(collapsed ? "split" : `${name}-collapsed`)}>{collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</Button>
      <Button variant="quiet" aria-label={maximized ? "Restore split" : `Maximize ${name}`} title={maximized ? "Restore split" : `Maximize ${name}`}
        onClick={() => setLayout(maximized ? "split" : `${name}-max`)}>{maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</Button>
    </div>;
  };
  return <div className="dp-split" data-layout={layout} style={{ "--dp-split": `${split}%` } as CSSProperties}>
    <section className="dp-request-panel" aria-label="Request configuration">
      <div className="dp-tab-line dp-request-tabs"><span className="dp-panel-name">Request</span>
        <Tabs label="Request configuration" group={group} items={requestSections} value={section} onChange={(next) => { selectRequest(next); }} />
        {panelActions("request")}
      </div>
      <div className="dp-config-content">
        {issue?.field === section && section !== "body" && <p className="dp-field-error px-3 py-2" role="alert">{issue.message}</p>}
        <fieldset disabled={readonly} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabPanel group={group} id="headers" active={section === "headers"} className="overflow-auto">
            <KeyValueEditor label="Header" rows={draft.headers} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined} onChange={(headers) => update({ headers })} />
          </TabPanel>
          <TabPanel group={group} id="params" active={section === "params"} className="overflow-auto">
            <KeyValueEditor label="Query parameter" rows={draft.queries} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined} onChange={(queries) => update({ queries })} />
          </TabPanel>
          <TabPanel group={group} id="body" active={section === "body"} className="dp-body-editor">
            {!bodyAllowed && <div className="dp-body-unavailable">Body unavailable for {draft.method} requests.</div>}
            <div className="dp-body-input" hidden={!bodyAllowed}>
              <JsonEditor label="JSON body" value={draft.bodyText} onChange={(bodyText) => update({ bodyText })}
                error={bodyAllowed && issue?.field === "body" ? issue.message : undefined}
                placeholder="Enter an optional JSON body" validateWhileEditing={false} disabled={readonly || !bodyAllowed} fill />
            </div>
          </TabPanel>
          <TabPanel group={group} id="auth" active={section === "auth"} className="overflow-auto p-3">
            <RequestAuthEditor draft={draft.auth} onChange={(auth) => update({ auth })} />
          </TabPanel>
        </fieldset>
      </div>
    </section>
    {layout === "split" && <Divider axis="y" label="Resize request and response" value={split} min={20} max={75} onChange={setSplit} reset={() => setSplit(44)} />}
    <WorkspaceResponse key={tab.id} result={tab.reply?.result ?? null} busy={busy} canSend={canSend}
      workbench={{ controls: panelActions("response"), stale, view: tab.responseSection ?? "body", onView: selectResponse }} />
  </div>;
}
