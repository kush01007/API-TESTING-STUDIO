/** Purpose: Presents opt-in, privacy, model and provider credentials in Workbench settings. */

import { useEffect, useState, type FormEvent } from "react";
import type { AiKeyBudget } from "@/ai/client";
import { Button, LoadingState, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";

type Settings = { deploymentEnabled: boolean; workspaceEnabled: boolean; allowEditors: boolean; zeroRetention: boolean;
  provider: "openrouter" | "sandbase"; platform: string; privacyBlock: string | null;
  model: string; modelOverride: string; keyConfigured: boolean; workspaceKey: boolean; encryptionAvailable: boolean; canManage: boolean;
  freeOnly: boolean; requests: number; limit: number; automatic: boolean; personal: boolean;
  accountRequests: number; accountLimit: number; deploymentLimit: number; concurrencyLimit: number };
type Action = "settings" | "connection" | "models";
const message = (error: unknown) => error instanceof Error ? error.message : "AI settings are unavailable.";

export function AiSettingsView({ workspaceId }: { workspaceId: string }) {
  const [settings, setSettings] = useState<Settings>();
  const [savedProvider, setSavedProvider] = useState("");
  const [models, setModels] = useState<{ id: string; free: boolean }[]>();
  const [key, setKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [pending, setPending] = useState<Action>();
  const [provider, setProvider] = useState<{ compatible: boolean; keyBudget?: AiKeyBudget }>();
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<Settings>("ai", "GET", undefined, controller.signal, workspaceId).then((value) => {
      setSettings(value); setSavedProvider(value.provider);
    }).catch((error) => {
      if (!controller.signal.aborted) setNote({ text: message(error), error: true });
    });
    return () => controller.abort();
  }, [workspaceId, retry]);

  async function action(kind: Action, event?: FormEvent) {
    event?.preventDefault();
    if (!settings || pending) return;
    setPending(kind);
    setNote(undefined);
    try {
      if (kind === "models") {
        const result = await teamRequest<{ models: { id: string; free: boolean }[] }>("ai?models=1&provider=" + settings.provider, "GET", undefined, undefined, workspaceId);
        setModels(result.models);
        if (!result.models.length) setNote({ text: "No structured-output models currently match the deployment policy." });
      } else if (kind === "connection") {
        const result = await teamRequest<{ compatible: boolean; privacyBlock?: string; keyBudget?: AiKeyBudget }>("ai", "POST", { action: kind }, undefined, workspaceId);
        setProvider(result);
        setNote({ text: result.privacyBlock ? "Model metadata verified. " + result.privacyBlock : result.compatible ? "The provider accepted the saved credential." : "The key was accepted. Select a compatible structured-output model before generating.", error: !result.compatible });
      } else {
        setSettings(await teamRequest<Settings>("ai", "POST", { action: kind, provider: settings.provider, enabled: settings.workspaceEnabled,
          allowEditors: settings.allowEditors, zeroRetention: settings.zeroRetention, model: settings.modelOverride, key: key || undefined, removeKey },
        undefined, workspaceId));
        setKey("");
        setSavedProvider(settings.provider);
        setRemoveKey(false);
        setProvider(undefined);
        setNote({ text: "AI settings saved." });
      }
    } catch (error) { setNote({ text: message(error), error: true }); }
    finally { setPending(undefined); }
  }
  return <div className="dp-ci-stack dp-ai-settings">
    {note && <Notice tone={note.error ? "error" : "success"} action={!settings && <Button onClick={() => setRetry((value) => value + 1)}>Retry</Button>}>{note.text}</Notice>}
    {!settings && !note && <LoadingState>Loading AI settings…</LoadingState>}
    {settings && <>
      {!settings.deploymentEnabled && <Notice>AI is disabled on this deployment. Rule-based test generation is available.</Notice>}
      {settings.privacyBlock && <Notice>{settings.privacyBlock}</Notice>}
      <dl className="dp-metadata"><div><dt>Provider</dt><dd>{savedProvider === "sandbase" ? "SandBase" : "OpenRouter"}</dd></div>
        <div><dt>Credential</dt><dd>{settings.workspaceKey ? "Workspace key configured" : settings.keyConfigured ? "Platform-managed" : "Unavailable"}</dd></div>
        <div><dt>Studio workspace</dt><dd>{settings.requests} / {settings.limit} requests today (UTC)</dd></div>
        <div><dt>Studio account</dt><dd>{settings.accountRequests} / {settings.accountLimit} requests in the last minute</dd></div>
        <div><dt>Studio deployment</dt><dd>{settings.deploymentLimit} requests per UTC day · {settings.concurrencyLimit} concurrent</dd></div>
        <div><dt>Provider limits</dt><dd>{provider?.keyBudget?.remaining !== undefined
          ? `$${provider.keyBudget.remaining.toFixed(2)} remaining on this workspace key${provider.keyBudget.reset ? ` (${provider.keyBudget.reset})` : ""}`
          : "Provider rate and credit limits apply separately."}</dd></div>
        <div><dt>Model policy</dt><dd>{settings.freeOnly ? "Free models only" : "Deployment-approved pricing limits"}</dd></div></dl>
      <p>{settings.automatic ? "This workspace uses deployment defaults. " : ""}Standard mode allows possible retention or training under provider terms. Strict mode requires zero data retention.</p>
      {settings.canManage && <form onSubmit={(event) => void action("settings", event)}>
        <fieldset disabled={!settings.canManage || Boolean(pending)} className="dp-aligned-form">
          <label><span>AI provider</span><select className="studio-control" value={settings.provider} onChange={(event) => {
            const name = event.target.value === "sandbase" ? "sandbase" : "openrouter";
            setKey(""); setModels(undefined); setProvider(undefined); setNote(undefined);
            setSettings({ ...settings, provider: name, model: "", modelOverride: "" });
          }}><option value="openrouter">OpenRouter{settings.platform === "openrouter" ? " · Platform" : ""}</option>
            <option value="sandbase">SandBase{settings.platform === "sandbase" ? " · Platform" : ""}</option></select></label>
          <label><span>Enable AI for this workspace</span><input type="checkbox" checked={settings.workspaceEnabled}
            onChange={(event) => setSettings({ ...settings, workspaceEnabled: event.target.checked })} /></label>
          {!settings.personal && <label><span>Allow Editors to generate</span><input type="checkbox" checked={settings.allowEditors}
            onChange={(event) => setSettings({ ...settings, allowEditors: event.target.checked })} /></label>}
          <label><span>Strict privacy · zero data retention</span><input type="checkbox" checked={settings.zeroRetention}
            onChange={(event) => setSettings({ ...settings, zeroRetention: event.target.checked })} /></label>
          <label><span>Provider model</span><select className="studio-control" value={settings.modelOverride} onChange={(event) => setSettings({ ...settings, modelOverride: event.target.value })}>
            <option value="">Deployment default{!settings.modelOverride && settings.model ? ` · ${settings.model}` : ""}</option>
            {settings.provider === "sandbase" && settings.modelOverride !== "deepseek/deepseek-v4.1-flash:free" &&
              <option value="deepseek/deepseek-v4.1-flash:free">DeepSeek V4.1 Flash · Standard only</option>}
            {settings.modelOverride && !models?.some(({ id }) => id === settings.modelOverride) && <option value={settings.modelOverride}>{settings.modelOverride}</option>}
            {models?.map(({ id, free }) => <option key={id} value={id}>{id}{free ? " · Free" : ""}</option>)}
          </select></label>
          <label><span>Replace workspace API key</span><input className="studio-control" type="password" value={key} autoComplete="new-password"
            disabled={!settings.encryptionAvailable || removeKey} onChange={(event) => setKey(event.target.value)} /></label>
          {settings.workspaceKey && <label><span>Remove workspace key</span><input type="checkbox" checked={removeKey}
            onChange={(event) => { setKey(""); setRemoveKey(event.target.checked); }} /></label>}
        </fieldset>
        {settings.canManage && <div className="dp-ci-actions">
          <Button disabled={Boolean(pending) || !settings.deploymentEnabled} onClick={() => void action("models")}>{pending === "models" ? "Discovering…" : "Discover models"}</Button>
          <Button disabled={Boolean(pending) || !settings.deploymentEnabled || !settings.keyConfigured || Boolean(key) || removeKey || savedProvider !== settings.provider} onClick={() => void action("connection")}>{pending === "connection" ? "Checking…" : "Test saved connection"}</Button>
          {settings.provider === "sandbase" && settings.zeroRetention && <p role="alert">SandBase cannot verify zero data retention. Choose a compatible provider or explicitly select Standard mode.</p>}
          <Button disabled={Boolean(pending) || settings.provider === "sandbase" && settings.zeroRetention} type="submit" variant="primary">{pending === "settings" ? "Saving…" : "Save AI settings"}</Button>
        </div>}
      </form>}
    </>}
  </div>;
}
