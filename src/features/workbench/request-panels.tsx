/** Purpose: Presents approved request and response panels with the real Workbench draft and result state. */

import { useId, type CSSProperties } from "react";
import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react";
import { sensitiveName } from "@/features/workspace/workspace-data";
import type { DraftField, RequestDraft } from "@/features/playground/request-draft";
import { Button, Tabs, TabPanel } from "@/features/playground/workspace-controls";
import { Divider } from "./controls";
import { RequestAuthPanel } from "./request-auth-panel";
import { RequestBodyEditor } from "./request-body-editor";
import { RequestFields } from "./request-fields";
import { ResponsePanel } from "./response-panel";
import { pathParameters } from "./request-panel-data";
import type { UtilityTab } from "./request-utility";
import type { RequestSection, RequestTab, ResponseSection } from "./request-tabs";

export type PanelLayout = "split" | "request-max" | "response-max" | "request-collapsed" | "response-collapsed";
export type EditorIssue = { field?: DraftField; message: string };
function displayCount(label: string, count: number) { return count ? `${label} · ${count}` : label; }

function RequestPanel({ tab, update, issue, layout, setLayout, readonly, selectRequest }: {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; issue?: EditorIssue; layout: PanelLayout;
  setLayout: (layout: PanelLayout) => void; readonly: boolean; selectRequest: (section: RequestSection) => void;
}) {
  const group = useId();
  const { draft } = tab;
  const bodyAllowed = draft.method !== "GET" && draft.method !== "HEAD";
  const mode = draft.advanced?.mode ?? "json";
  const section = tab.requestSection ?? (bodyAllowed && (draft.bodyText || mode !== "json" && mode !== "none") ? "body" : "headers");
  const path = pathParameters(draft.url);
  const actions = panelActions("request", layout, setLayout);
  const items = [
    ["headers", displayCount("Headers", draft.headers.length)],
    ["params", displayCount("Params", draft.queries.length)],
    ["path", displayCount("Path", path.length)],
    ["cookies", displayCount("Cookies", draft.advanced?.cookies?.length ?? 0)],
    ["body", displayCount("Body", Number(mode !== "none" && (mode !== "json" || Boolean(draft.bodyText))))],
    ["auth", "Auth"],
  ] as const;
  return <section className="dp-request-panel" aria-label="Request editor">
    <div className="dp-tab-line dp-request-tabs"><strong className="dp-collapsed-title">Request</strong>
      <Tabs label="Request configuration" group={group} items={items} value={section} onChange={selectRequest} />{actions}
    </div>
    <div className="dp-config-content">
      {issue?.field === section && section !== "body" && <p className="dp-field-error px-3 py-2" role="alert">{issue.message}</p>}
      <fieldset disabled={readonly} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabPanel group={group} id="headers" active={section === "headers"} className="min-h-0 flex-1">
          <RequestFields kind="Header" rows={draft.headers} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined}
            onChange={(headers) => update({ headers })} create={() => ({ id: Math.max(-1, ...draft.headers.map(({ id }) => id)) + 1, key: "", value: "" })} />
        </TabPanel>
        <TabPanel group={group} id="params" active={section === "params"} className="min-h-0 flex-1">
          <RequestFields kind="Parameter" rows={draft.queries} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined}
            onChange={(queries) => update({ queries })} create={() => ({ id: Math.max(-1, ...draft.queries.map(({ id }) => id)) + 1, key: "", value: "" })} />
        </TabPanel>
        <TabPanel group={group} id="path" active={section === "path"} className="min-h-0 flex-1">
          <div className="dp-pair-editor">
            {path.length > 0 ? <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Path parameter</th><th>Value</th></tr></thead><tbody>
              {path.map((name) => <tr key={name}><td><code>{name}</code></td><td><input className="studio-control" aria-label={`Path parameter ${name}`}
                type={sensitiveName.test(name) ? "password" : "text"}
                value={draft.advanced?.path?.find(({ key }) => key === name)?.value ?? ""}
                onChange={(event) => {
                  const values = draft.advanced?.path ?? [];
                  update({ advanced: { ...draft.advanced, path: [...values.filter(({ key }) => key !== name), { key: name, value: event.target.value }] } });
                }} /></td></tr>)}
            </tbody></table></div> : <p>Add <code>{"/{productId}"}</code> or <code>/:productId</code> to the URL.</p>}
            {path.length > 0 && <p className="dp-help-line mt-2">The URL keeps its placeholders. Values are encoded when you send or inspect it.</p>}
          </div>
        </TabPanel>
        <TabPanel group={group} id="cookies" active={section === "cookies"} className="min-h-0 flex-1">
          <RequestFields kind="Cookie" rows={draft.advanced?.cookies ?? []} create={() => ({ key: "", value: "" })}
            onChange={(cookies) => update({ advanced: { ...draft.advanced, cookies } })} />
        </TabPanel>
        <TabPanel group={group} id="body" active={section === "body"} className="dp-body-editor flex min-h-0 flex-1 flex-col">
          <RequestBodyEditor tab={tab} update={update} readonly={readonly} bodyAllowed={bodyAllowed} error={issue?.field === "body" ? issue.message : undefined} />
        </TabPanel>
        <TabPanel group={group} id="auth" active={section === "auth"} className="min-h-0 flex-1">
          <RequestAuthPanel draft={draft.auth} disabled={readonly} onChange={(auth) => update({ auth })} />
        </TabPanel>
      </fieldset>
    </div>
  </section>;
}

function panelActions(panel: "request" | "response", layout: PanelLayout, setLayout: (layout: PanelLayout) => void) {
  const collapsed = layout === `${panel}-collapsed`;
  const maximized = layout === `${panel}-max`;
  const collapseLabel = `${collapsed ? "Expand" : "Collapse"} ${panel} panel`;
  const maximizeLabel = `${maximized ? "Restore" : "Maximize"} ${panel} panel`;
  const CollapseIcon = (panel === "request") === collapsed ? ChevronDown : ChevronUp;
  return <div className="dp-panel-actions">
    <Button variant="quiet" title={collapseLabel} aria-label={collapseLabel} onClick={() => setLayout(collapsed ? "split" : `${panel}-collapsed`)}><CollapseIcon size={14} /></Button>
    {!collapsed && <Button variant="quiet" title={maximizeLabel} aria-label={maximizeLabel} onClick={() => setLayout(maximized ? "split" : `${panel}-max`)}>
      {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
    </Button>}
  </div>;
}

export function RequestPanels({ tab, update, issue, split, setSplit, layout, setLayout, busy, canSend, stale, readonly, selectRequest, selectResponse, setResponsePretty, setResponseSearch, openUtility } : {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; issue?: EditorIssue;
  split: number; setSplit: (value: number) => void; layout: PanelLayout; setLayout: (value: PanelLayout) => void;
  selectRequest: (section: RequestSection) => void; selectResponse: (section: ResponseSection) => void;
  setResponsePretty: (pretty: boolean) => void; openUtility: (tab: UtilityTab) => void;
  setResponseSearch: (search: string) => void;
  busy: boolean; canSend: boolean; stale: boolean; readonly: boolean;
}) {
  return <div className="dp-split" data-layout={layout} style={{ "--dp-split": `${split}%` } as CSSProperties}>
    <RequestPanel tab={tab} update={update} issue={issue} layout={layout} setLayout={setLayout} readonly={readonly} selectRequest={selectRequest} />
    {layout === "split" && <Divider axis="y" label="Resize request and response panels" value={split} min={20} max={75} onChange={setSplit} reset={() => setSplit(45)} />}
    <ResponsePanel headingId="dp-response-heading" result={tab.reply?.result ?? null} tab={tab.responseSection ?? "body"} setTab={selectResponse}
      pretty={tab.responsePretty ?? true} setPretty={setResponsePretty} busy={busy} canSend={canSend}
      stale={stale} openUtility={openUtility} actions={panelActions("response", layout, setLayout)}
      search={tab.responseSearch ?? ""} setSearch={setResponseSearch} validation={issue?.message} />
  </div>;
}
