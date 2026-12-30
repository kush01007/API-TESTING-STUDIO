/** Purpose: Presents the active request, scoped environment and real execution controls. */

import { useContext, useState } from "react";
import { Braces, Check, CircleAlert, LoaderCircle, Pencil, Save, Send, ShieldAlert } from "lucide-react";
import { Button, Dropdown, MethodSelect } from "@/features/playground/workspace-controls";
import { RequestTimeoutDialog } from "@/features/playground/request-timeout-dialog";
import type { RequestDraft } from "@/features/playground/request-draft";
import type { useProjectEnvironments } from "@/features/workspace/environment-client";
import { EnvironmentUrlPreview } from "@/features/workspace/environment-panel";
import { TargetSelector, useAgent } from "./local-agents";
import type { WorkspaceSection } from "@/features/workspace/workspace-location";
import type { RequestTool } from "./request-tools";
import { ContractButton, ContractEvidence } from "./contract-entry";
import { ActionMenu } from "./action-menu";
import type { AssistantAttachment } from "@/ai/assistant-data";
import { useAssistantEntry } from "./assistant-entry";
import { ScheduleEntryContext } from "./schedule-entry";
import { MonitorEntryContext } from "./monitor-entry";
import { ActionButton, InlineName, type NameEditor } from "./controls";
import { RequestPanels, type EditorIssue, type PanelLayout } from "./request-panels";
import { RequestInspector } from "./request-inspector";
import type { UtilityTab } from "./request-utility";
import { currentSaveFailure, isDirty, type RequestSection, type RequestTab, type ResponseSection } from "./request-tabs";

export function RequestEditor({ tab, workspaceId, executionAvailable, redirectLimit, issue: editorIssue, update, naming, rename, save, saveAll, saveAllReason, send, cancel, busy, saving, readOnly, writeInProgress, canEdit, environments,
  stale, split, setSplit, layout, setLayout, view, navigate, addToChain, generateAi, assistantAttachments, selectRequest, selectResponse, setResponsePretty, setResponseSearch, setUtility }: {
  tab: RequestTab; issue?: EditorIssue; update: (patch: Partial<RequestDraft>) => void; naming: NameEditor | null;
  workspaceId?: string; executionAvailable: boolean; redirectLimit: number;
  rename: () => void; save: (copy?: boolean) => void; saveAll: () => void; saveAllReason?: string; send: () => void; cancel: () => void;
  busy: boolean; saving: boolean; readOnly: boolean; writeInProgress: boolean; canEdit: boolean;
  environments: ReturnType<typeof useProjectEnvironments>; stale: boolean; split: number; setSplit: (value: number) => void;
  selectRequest: (section: RequestSection) => void; selectResponse: (section: ResponseSection) => void;
  setResponsePretty: (pretty: boolean) => void;
  setResponseSearch: (search: string) => void;
  layout: PanelLayout; setLayout: (value: PanelLayout) => void; view: RequestTool;
  navigate: (section: WorkspaceSection | "assertions") => void; addToChain: () => void;
  generateAi?: () => void;
  assistantAttachments: () => AssistantAttachment[];
  setUtility: (tab: UtilityTab | null) => void;
}) {
  const openAssistant = useAssistantEntry();
  const schedule = useContext(ScheduleEntryContext);
  const monitor = useContext(MonitorEntryContext);
  const [timeoutOpen, setTimeoutOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const { draft } = tab;
  const readonly = !canEdit || readOnly;
  const dirty = isDirty(tab);
  const saveFailure = dirty ? currentSaveFailure(tab) : undefined;
  const issue = editorIssue ?? (saveFailure?.field ? saveFailure : undefined);
  const saveState = !canEdit ? undefined : saving ? "saving" : saveFailure ? "failed" : dirty ? "unsaved" : tab.savedId ? "saved" : undefined;
  const saveLabel = saveState ? { saving: "Saving…", failed: "Save failed", unsaved: "Unsaved", saved: "Saved" }[saveState] : undefined;
  const field = issue?.field;
  const fieldInPanel = field === "headers" || field === "params" || field === "body" || field === "auth" || field === "path" || field === "cookies";
  const selectedSection = tab.requestSection ?? ((draft.method !== "GET" && draft.method !== "HEAD" && draft.bodyText) ? "body" : "headers");
  const hiddenFieldIssue = fieldInPanel && (view !== "request" || layout === "request-collapsed" || layout === "response-max" || selectedSection !== field || (field === "body" && (draft.method === "GET" || draft.method === "HEAD")));
  const agent = useAgent();
  const roleReason = canEdit ? undefined : "An editor role is required.";
  const sendReason = roleReason ?? (readOnly ? "Wait for the workspace change to finish." : busy ? "A request is in progress in this tab."
    : !agent?.targetRestored ? "Choose an execution target." : !executionAvailable ? "API execution is unavailable for this workspace." : !environments.runnable ? "Wait for the environment to load or retry loading it." : undefined);
  return <div className="dp-active-editor" data-request-tool={view} role="tabpanel" id="dp-active-request" aria-labelledby={`dp-request-tab-${tab.id}`}>
    <header className="dp-request-header">
      <div className="dp-context">
        <div className="dp-request-title">
          <span className="dp-request-icon" aria-hidden="true"><Braces size={15} /></span>
          <div className="dp-title-line">{naming ? <><h1 className="sr-only">{tab.name}</h1><InlineName label="Rename current request" {...naming} finishOnOutside /></>
            : <h1>{canEdit ? <ActionButton id="dp-rename-current-request" variant="quiet" className="dp-title-name" title="Rename request" onClick={rename}
              reason={writeInProgress ? "Wait for the workspace change to finish." : undefined}
              onKeyDown={(event) => { if (event.key === "F2") { event.preventDefault(); rename(); } }}>
              <span>{tab.name}</span><Pencil size={13} aria-hidden="true" />
            </ActionButton> : <span className="dp-title-name">{tab.name}</span>}</h1>}</div>
        </div>
        <div className="dp-context-actions">
          <TargetSelector busy={busy} url={draft.url} />
          <Dropdown label="Environment" value={environments.data?.activeId ?? ""} options={[{ value: "", label: "No environment" },
            ...(environments.data?.environments.map(({ id, name }) => ({ value: id, label: name })) ?? [])]}
            className="dp-environment-choice" prefix={<span className="dp-dot" aria-hidden="true"
              data-tone={environments.summary?.name.toLowerCase() === "production" ? "accent"
                : environments.summary?.name.toLowerCase() === "staging" ? "warning"
                  : /local|development/.test(environments.summary?.name.toLowerCase() ?? "") ? "positive" : undefined} />}
            disabled={!environments.data || environments.choosing || busy || writeInProgress} onChange={(id) => { if (id !== (environments.data?.activeId ?? "")) void environments.choose(id); }} />
          <ActionButton variant="secondary" className="dp-save" aria-label={dirty ? "Save request, unsaved changes" : "Save request"}
            aria-describedby="dp-request-save-status"
            title="Save request · Ctrl S" reason={roleReason ?? (writeInProgress ? "A workspace change is already in progress."
              : naming ? "Confirm the request name first." : tab.savedId && !dirty ? "The request is already saved." : undefined)}
            onClick={() => save()}><Save size={14} /><span>Save</span></ActionButton>
          {tab.recovered && <span className="dp-save-status" role="status" title="Review this draft before saving.">Recovered</span>}
          <span id="dp-request-save-status" className="dp-save-status" data-state={saveState} role="status"
            title={saveState === "failed" ? saveFailure?.message : saveLabel}>
            {saveState === "saved" && <Check size={13} aria-hidden="true" />}
            {saveState === "failed" && <CircleAlert size={13} aria-hidden="true" />}
            <span className="sr-only">{saveLabel}</span>
          </span>
          <ActionMenu label="Request options" actions={[
            { label: "Inspect resolved request", disabled: !executionAvailable || !canEdit || !environments.runnable,
              reason: !executionAvailable ? "API execution is unavailable for this workspace." : !canEdit ? "An editor role is required." : undefined,
              run: () => setInspectorOpen(true) },
            ...(canEdit ? [{ label: "Rename request", disabled: writeInProgress || Boolean(naming), reason: writeInProgress ? "A workspace change is already in progress."
              : naming ? "Confirm the current request name first." : undefined, run: rename }] : []),
            ...(tab.savedId && canEdit ? [{ label: "Save as", disabled: writeInProgress || Boolean(naming), run: () => save(true) }] : []),
            ...(canEdit ? [{ label: "Save All", shortcut: "Control+Shift+S", separator: Boolean(tab.savedId), disabled: Boolean(saveAllReason), reason: saveAllReason, run: saveAll },
              { label: redirectLimit ? "Request settings" : "Request timeout", disabled: readOnly, run: () => setTimeoutOpen(true) }] : []),
            ...(canEdit ? [{ label: "Add to Chain", disabled: writeInProgress, run: addToChain }] : []),
            ...(schedule && tab.savedId ? [{ label: "Schedule saved request", run: () => schedule({ kind: "requests", id: tab.savedId!, name: tab.name }) }] : []),
            ...(monitor && tab.savedId ? [{ label: "Monitor this API", run: () => monitor({ id: tab.savedId!, name: tab.name }) }] : []),
            ...(openAssistant ? [
              { label: "Improve request", separator: true, run: () => openAssistant({ prompt: "Review this request and propose improvements to its configuration.", attachments: assistantAttachments().filter(({ kind }) => kind === "draft") }) },
              { label: "Generate tests", run: () => openAssistant({ prompt: "Suggest positive, negative and boundary test cases for this request. Explain the assumptions.", attachments: assistantAttachments() }) },
            ] : []),
            ...(canEdit && generateAi ? [{ label: "Generate tests with AI", disabled: writeInProgress, run: generateAi }] : []),
            { label: "Manage environments", run: () => navigate("environments") },
          ]} />
        </div>
      </div>
      {!saving && saveFailure && !saveFailure.field && <p className="dp-field-error" role="alert">{saveFailure.message}</p>}
      <form id="studio-send-request" aria-label="Send a request" className="dp-execute" noValidate onSubmit={(event) => { event.preventDefault(); send(); }}>
        <div className="dp-url-group">
          {readonly ? <span className="dp-method dp-method-static">{draft.method}</span>
            : <MethodSelect value={draft.method} onChange={(method) => update({ method })} className="dp-method" />}
          <input id="dp-request-url" aria-label="Request URL" aria-invalid={issue?.field === "url"} aria-describedby={issue?.field === "url" ? "dp-url-error" : undefined}
            readOnly={readonly} spellCheck={false} autoComplete="off" placeholder="{{baseUrl}}/v1/resource" value={draft.url} onChange={(event) => update({ url: event.target.value })} />
        </div>
        <ActionButton id="dp-send" type="submit" variant="primary" reason={sendReason} className="dp-send" title="Send request · Ctrl Enter">
          {busy ? <LoaderCircle size={14} className="dp-spinner" /> : <Send size={14} />}{busy ? "Sending…" : "Send"}
        </ActionButton>
        {busy && <Button onClick={cancel}>Cancel</Button>}
      </form>
      {!issue && <EnvironmentUrlPreview template={draft.url} catalog={environments} local={agent?.local} />}
      {issue && (!issue.field || issue.field === "url" || issue.field === "timeout") && <p id={issue.field === "url" ? "dp-url-error" : undefined} className="dp-field-error" role="alert">{issue.message}</p>}
      {hiddenFieldIssue && issue && <p className="dp-field-error flex flex-wrap items-center gap-2" role="alert">{issue.message}
        <Button variant="quiet" onClick={() => { navigate("request"); setLayout("split"); if (fieldInPanel) selectRequest(field); }}>Review configuration</Button>
      </p>}
      {environments.error && <p className="dp-field-error flex items-center gap-2" role="alert">{environments.error}<Button onClick={environments.retry}>Retry environments</Button></p>}
      {tab.needsSecrets && <span className="dp-save-status dp-credential-note" role="note" aria-label="Credential values were omitted when this request was saved. Use environment secret references or re-enter them after reopening." title="Credentials are omitted from saved requests. Use environment secret references or re-enter credentials when you reopen a request.">
        <ShieldAlert size={14} aria-hidden="true" />Credentials omitted on save
      </span>}
    </header>
    <nav className="dp-editor-nav" aria-label="Request tools">
      {([["request", "Request"], ["assertions", "Assertions"], ["tests", "Tests"], ["regression", "Regression"]] as const).map(([id, label]) =>
        <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => navigate(id)}>{label}</button>)}
      <ContractButton request={tab.savedId} />
    </nav>
    {tab.reply && view === "request" && <ContractEvidence workspaceId={workspaceId} projectId={tab.projectId}
      run={(tab.reply.result as { runId?: string }).runId} />}
    {tab.reply && (view !== "request" || layout === "request-max" || layout === "response-collapsed") && <div className="dp-result-notice">
      <span role="status">{stale ? "The previous result may be outdated." : "Execution result available."}</span>
      <Button variant="quiet" onClick={() => { navigate("request"); setLayout("split"); }}>View response</Button>
    </div>}
    <div className="dp-tool-host" hidden={view !== "request"}>
      <RequestPanels tab={tab} update={update} issue={issue} split={split} setSplit={setSplit} layout={layout} setLayout={setLayout}
        busy={busy} canSend={!sendReason} stale={stale} readonly={readonly} selectRequest={selectRequest} selectResponse={selectResponse}
        setResponsePretty={setResponsePretty} setResponseSearch={setResponseSearch} openUtility={setUtility} />
    </div>
    {timeoutOpen && <RequestTimeoutDialog timeout={draft.timeout} maxRedirects={draft.maxRedirects} redirectLimit={redirectLimit} onClose={() => setTimeoutOpen(false)}
      onSave={(timeout, maxRedirects) => { update({ timeout, ...(maxRedirects !== undefined && { maxRedirects }) }); setTimeoutOpen(false); }} />}
    {inspectorOpen && <RequestInspector draft={draft} workspaceId={workspaceId}
      environment={environments.active && { projectId: tab.projectId, environmentId: environments.active.id, revision: environments.active.updatedAt }}
      close={() => setInspectorOpen(false)} />}
  </div>;
}
