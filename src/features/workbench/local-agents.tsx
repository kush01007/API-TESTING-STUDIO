/** Purpose: Selects a private execution target and manages device pairing in the Workbench. */
"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { Computer, Plus } from "lucide-react";
import { ActionMenu, Button, Dropdown, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { CopyButton } from "@/features/playground/workspace-code";
import { teamRequest } from "@/features/workspace/team-client";
import type { Permissions } from "@/engine/local/protocol";
import { Dialog, type Notify } from "./controls";
import { useLayoutPreference } from "./layout";

type Device = { id: string; name: string; version: string; platform: string; status: string; lastSeen?: string; expiresAt: string; permissions?: Permissions };
type Pending = Pick<Device, "id" | "name" | "platform" | "version"> & { proof: string; replacesId?: string };
type Catalog = { devices: Device[]; pending: Pending[]; available: boolean };
type Pair = { id: string; code: string; expiresAt: string };
type Action = { type: "rename" | "disconnect" | "revoke" | "diagnose"; device: Device } | { type: "pair"; pair: Pair };

export function useAgents(workspaceId: string | undefined, projectId: string | undefined, scope: string, active: boolean, notify: Notify) {
  const [selection, select, targetRestored] = useLayoutPreference("executionTarget", "cloud",
    (value) => value === "cloud" || typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value), scope);
  const [data, setData] = useState<Catalog>();
  const [loadedScope, setLoadedScope] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState<Action>();
  const [saving, setSaving] = useState(false);
  const [retain, setRetain] = useState("");
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const [expired, setExpired] = useState(false);
  const device = data?.devices.find(({ id }) => id === selection);
  const local = selection !== "cloud";
  const selectable = (item: Device) => !item.permissions?.headless &&
    (!item.permissions?.workspace || item.permissions.workspace === workspaceId) &&
    (!item.permissions?.project || item.permissions.project === projectId);
  const ready = targetRestored && (!local || loadedScope === scope && !!device && device.status === "Connected" && selectable(device));

  const headers: Record<string, string> = local && projectId ? { "x-studio-device": selection,
    "x-studio-history-project": projectId, ...(retain === scope + selection && { "x-studio-retain": "1" }) } : {};
  const pairing = dialog?.type === "pair" ? dialog.pair : undefined;
  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(pairing.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [pairing]);
  useEffect(() => {
    if (!workspaceId || !(active || open || local || dialog)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let retry = false;
    async function load() {
      if (!document.hidden) {
        try {
          const result = await teamRequest<Catalog>("agents", "GET", undefined, controller.signal, workspaceId);
          if (!controller.signal.aborted) { retry = false; setLoadedScope(scope); setData(result); setError(""); }
        } catch (problem) {
          if (controller.signal.aborted) return;
          setError(problem instanceof Error ? problem.message : "Could not load Local Agents.");
          setData(undefined);
          retry = true;
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(load, pairing || retry ? 2400 : local || open ? 6000 : 30_000);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, workspaceId, open, local, pairing, refresh, dialog, scope]);
  function reload() { setRefresh((value) => value + 1); }
  async function change(action: string, id?: string, proof?: string) {
    if (saving) return;
    setSaving(true);
    try {
      const pair = await teamRequest<Pair>("agents", "POST", { action, id, proof, ...(action === "rename" && { name }) }, undefined, workspaceId);
      if (action === "pair") { setExpired(false); setDialog({ type: "pair", pair }); }
      else {
        setDialog(undefined);
        if (action === "approve") notify("Device paired. Start the agent to connect.");
        else if (action !== "cancel") notify("Local Agent updated.");
      }
      reload();
    } catch (problem) {
      notify(problem instanceof Error ? problem.message : "Could not update the device.", "error");
    } finally { setSaving(false); }
  }
  return { data, error, reload, selectable, selection, select, local, ready, targetRestored, device, headers, scope, retain, setRetain, dialog, setDialog,
    saving, name, setName, open, setOpen, change, expired };
}

export const AgentContext = createContext<ReturnType<typeof useAgents> | null>(null);
export function useAgent() { return useContext(AgentContext); }

export function TargetSelector({ busy, url }: { busy?: boolean; url?: string }) {
  const agent = useAgent();
  if (!agent) return null;
  const { device, local, selection, ready, data, scope, retain } = agent;
  const suggest = agent.targetRestored && !local && url && /^https?:\/\/(?:localhost\b|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\]|\[f[cd][a-f\d]{2}:)/i.test(url);
  const choices = data?.devices.filter((d) => agent.selectable(d) || d.id === selection) ?? [];
  return <div className="dp-agent-choice">
    <Dropdown label="Execution target" value={agent.targetRestored ? selection : ""} disabled={busy} prefix={<Computer size={14} aria-hidden="true" />}
      options={[{ value: "cloud", label: "Cloud" }, ...choices.map((d) => ({ value: d.id, label: "Local · " + d.name +
        (d.status === "Connected" && !d.permissions?.headless ? "" : " · " + (d.permissions?.headless ? "Headless" : d.status)) })),
        ...(local && !device ? [{ value: selection, label: "Local · Unavailable" }] : []), { value: "connect", label: "Connect device…" }]}
      onChange={(id) => { if (id === "connect") agent.setOpen(true); else { agent.select(id); agent.setRetain(""); } }} />
    {local && <label className="inline-flex items-center gap-1 text-xs" title="Keep redacted local response evidence in shared project History. Otherwise only metadata and contract verdicts are retained.">
      <input type="checkbox" checked={retain === scope + selection} disabled={busy} onChange={(event) => agent.setRetain(event.target.checked ? scope + selection : "")} />Sync evidence
    </label>}
    {local && !ready && <Button variant="quiet" onClick={() => agent.setOpen(true)}>Agent unavailable</Button>}
    {suggest && <Button variant="quiet" onClick={() => agent.setOpen(true)}>Use Local Agent</Button>}
  </div>;
}

function Command({ text }: { text: string }) {
  return <div className="dp-ci-actions"><code>{text}</code><CopyButton label={"Copy " + text.split(" ").slice(0, 3).join(" ")} text={text} /></div>;
}

export function LocalAgents() {
  const agent = useAgent();
  if (!agent) return null;
  const { data, error, change, saving } = agent;
  return <section className="dp-agent-list">
    <div className="dp-ci-actions"><h3>Local Agents</h3><Button disabled={!data?.available || saving} onClick={() => change("pair")}><Plus size={14} />Connect device</Button></div>
    {error ? <Notice tone="error" action={<Button onClick={agent.reload}>Retry</Button>}>{error}</Notice> : !data ? <LoadingState>Loading devices…</LoadingState> :
      !data.available ? <Notice>Ask your administrator to enable encrypted workspace storage.</Notice> : !data.devices.length ?
        <p>Connect your CLI to run private APIs from this computer.</p> : data.devices.map((device) => {
        const { id, name, platform, version, lastSeen, status, permissions } = device;
        return <div className="dp-agent-row" key={id}>
          <div className="dp-ci-actions"><strong>{name}</strong><StatusBadge tone={status === "Connected" ? "positive" : "neutral"}>{status}</StatusBadge>
            <span>{platform} · v{version} · {permissions?.headless ? "Headless" : "Interactive"}</span>
            {agent.open && <Button disabled={status !== "Connected" || !agent.selectable(device)} onClick={() => { agent.select(id); agent.setRetain(""); agent.setOpen(false); }}>Use device</Button>}
            <ActionMenu label={"Actions for " + name} actions={[
              { label: "Rename", run: () => { agent.setName(name); agent.setDialog({ type: "rename", device }); } },
              { label: "Diagnose", run: () => agent.setDialog({ type: "diagnose", device }) },
              { label: "Rotate credential", run: () => change("pair", id) },
              ...(status === "Connected" ? [{ label: "Disconnect", run: () => agent.setDialog({ type: "disconnect", device }) }] : []),
              { label: "Revoke", danger: true, run: () => agent.setDialog({ type: "revoke", device }) },
            ]} />
          </div>
          <small>Last seen {lastSeen ? new Date(lastSeen).toLocaleString() : "never"} · {permissions?.origins.join(", ") || "Start the agent to approve origins."}</small>
        </div>;
      })}
  </section>;
}

export function AgentDialogs() {
  const agent = useAgent();
  if (!agent) return null;
  const { dialog, setDialog, saving, change, data } = agent;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const pending = dialog?.type === "pair" ? data?.pending.find(({ id }) => id === dialog.pair.id) : undefined;
  const device = dialog && dialog.type !== "pair" ? dialog.device : undefined;
  function close() {
    if (dialog?.type === "pair") void change("cancel", dialog.pair.id);
    else setDialog(undefined);
  }
  return <>
    {agent.open && !dialog && <Dialog title="Execution target" close={() => agent.setOpen(false)} restoreFocus><LocalAgents /></Dialog>}
    {dialog?.type === "pair" && <Dialog title="Connect a Local Agent" close={close} locked={saving} restoreFocus>
      <p>From the Studio repository, build and install the CLI. Run the pairing command and paste the code into the hidden prompt.</p>
      <Command text="npm run cli:build" /><Command text="npm install -g ./packages/cli" />
      <Command text={"studio agent pair --server " + origin} />
      {agent.expired ? <Notice tone="error">Code expired. Connect again.</Notice> : pending ? <>
        <p>Connecting · {pending.name} · {pending.platform} · v{pending.version}</p>
        <p>Match this fingerprint with the CLI before approving. {pending.replacesId && "Approval replaces the existing credential."}</p>
        <code>{pending.proof.slice(0, 12).toUpperCase()}</code>
        <Button variant="primary" disabled={saving} onClick={() => change("approve", pending.id, pending.proof)}>Approve device</Button>
      </> : <div className="dp-ci-actions"><input className="studio-control min-w-0 flex-1" readOnly value={dialog.pair.code} aria-label="Pairing code" />
        <CopyButton label="Copy pairing code" text={dialog.pair.code} /><small>Single use · expires in 5 minutes</small></div>}
      <Command text={"studio agent start --server " + origin + " --allow http://localhost:3001"} />
      <small>Replace the example origin with your API’s protocol, host and port.</small>
    </Dialog>}
    {dialog?.type === "diagnose" && <Dialog title="Agent diagnostics" close={close} restoreFocus>
      <p>{dialog.device.name} · {dialog.device.status} · expires {new Date(dialog.device.expiresAt).toLocaleString()}</p>
      <p>Device ID <code>{dialog.device.id}</code></p>
      {dialog.device.permissions?.workspace && <p>Workspace {dialog.device.permissions.workspace}</p>}
      <p>{dialog.device.permissions?.types.join(", ")} {dialog.device.permissions?.headless ? "· Unattended enabled" : "· Unattended disabled"}</p>
      {dialog.device.permissions?.project && <p>Project {dialog.device.permissions.project}</p>}
      <Command text={"studio agent diagnose --server " + origin} />
      <Command text={"studio agent start --server " + origin + " --allow http://localhost:3001"} />
    </Dialog>}
    {device && dialog && dialog.type !== "diagnose" && dialog.type !== "pair" && <Dialog title={dialog.type === "rename" ? "Rename device" : dialog.type === "revoke" ? "Revoke device" : "Disconnect device"} close={close} locked={saving} restoreFocus>
      <form onSubmit={(event) => { event.preventDefault(); void change(dialog.type, device.id); }}>
        {dialog.type === "rename" ? <input className="studio-control" autoFocus aria-label="Device name" maxLength={100} value={agent.name} onChange={(event) => agent.setName(event.target.value)} required /> :
          <p>{device.name} will stop accepting jobs. {dialog.type === "revoke" ? "Pair again to restore access." : "Start the agent again to reconnect."}</p>}
        <div className="dp-ci-actions"><Button onClick={close}>Cancel</Button><Button type="submit" disabled={saving}>{dialog.type === "rename" ? "Save" : dialog.type === "revoke" ? "Revoke" : "Disconnect"}</Button></div>
      </form>
    </Dialog>}
  </>;
}
