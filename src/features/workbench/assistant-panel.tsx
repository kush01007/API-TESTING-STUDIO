/** Purpose: Provides the Workbench Assistant conversation, context controls and explicit proposal review. */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, History, Plus, Paperclip, MessageSquare, X } from "lucide-react";
import { studioClientHeaders } from "@/features/account/account-client";
import { Button, LoadingState, Notice } from "@/features/playground/workspace-controls";
import { CopyButton, JsonEditor, parseJson } from "@/features/playground/workspace-code";
import { teamRequest } from "@/features/workspace/team-client";
import { workspaceHeader } from "@/features/workspace/team-data";
import { assistantLabels, maxAssistantAttachments, maxAssistantPrompt, type AssistantAttachment, type AssistantChat,
  type AssistantProposal, type AssistantSummary, type AssistantTurn, type ReferenceKind } from "@/ai/assistant-data";
import { useSharing, type Sharing } from "./ai-disclosure";
import { useLayoutPreference, within } from "./layout";
import { Dialog, Divider, SearchField } from "./controls";
import { ActionMenu } from "./action-menu";
import { AssistantMarkdown } from "./assistant-markdown";
import type { AssistantEntry } from "./assistant-entry";

type Settings = Sharing & { enabled: boolean; canManage: boolean; allowEditors: boolean; requests: number; limit: number; keyConfigured: boolean;
  provider: string; model: string; accountRequests: number; accountLimit: number; deploymentLimit: number; concurrencyLimit: number };
type HistoryPage = { chats: AssistantSummary[]; next: string | null; settings: Settings; models?: { id: string; free: boolean }[]; modelError?: string };
type Resource = { id: string; name: string };
type Catalog = { requests: Resource[]; suites: Resource[]; workflows: Resource[]; baselines: Resource[]; executions: Resource[] };
type Target = { kind: ReferenceKind; id: string; name: string };
type PendingReply = { controller: AbortController; operation: string; chatId?: string; stop?: Promise<boolean> };
type StreamEvent = { type: "progress"; stage: string; characters?: number } | { type: "preview"; text: string; append: boolean }
  | { type: "result"; chat: AssistantChat } | { type: "error"; message: string; status: number };
const resourceKey = { request: "requests", suite: "suites", workflow: "workflows", baseline: "baselines", execution: "executions" } as const;
const kinds = Object.keys(resourceKey) as ReferenceKind[];
const keyOf = (item: AssistantAttachment) => item.kind + ("id" in item ? "/" + item.id + "/" + (item.caseId ?? "") : "");
const message = (error: unknown) => error instanceof Error ? error.message : "The Assistant request failed.";

function requestTarget(text: string) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") return JSON.stringify({ method: value.method, url: value.url }, null, 2);
  } catch { /* The editable proposal may be incomplete. */ }
  return "Enter a valid request definition.";
}

function compactAttachment(item: AssistantAttachment): AssistantAttachment {
  if (!("value" in item) || item.kind === "source" || item.kind === "openapi") return item;
  let budget = 1400;
  function compact(value: unknown, key = "", depth = 0, shapeOnly = false): unknown {
    if (--budget < 0 || depth > 10) return undefined;
    const shape = shapeOnly || ["body", "previous", "current"].includes(key);
    if (typeof value === "string") return shape ? "" : value.slice(0, key === "url" ? 4096 : 240);
    if (Array.isArray(value)) return value.slice(0, shape ? 1 : 16).map((part) => compact(part, "", depth + 1, shape));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 24).map(([name, part]) => [name,
      key === "headers" ? "" : compact(part, name, depth + 1, shape),
    ]));
    return value;
  }
  return { ...item, value: compact(item.value) };
}

async function readEvents(response: Response, signal: AbortSignal, receive: (event: StreamEvent) => void) {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? "The Assistant request was rejected.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The Assistant response was empty.");
  const decoder = new TextDecoder();
  let buffer = "", bytes = 0, ended = false;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 650_000) throw new Error("The Assistant response exceeded the display limit.");
      buffer += decoder.decode(part.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) {
        const event = JSON.parse(line) as StreamEvent;
        if (event.type === "error") throw new Error(event.status === 429 ? "AI request limit reached. Try again later." : event.message);
        if (event.type === "result") ended = true;
        receive(event);
      }
    }
    if (!ended) throw new Error("The Assistant stream closed before the reply was ready. Retry to recover the conversation.");
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export function AssistantPanel({ workspaceId, projectId, open, close, entry, currentAttachments, openReference, afterApply, requestBefore }: {
  workspaceId: string; projectId: string; open: boolean; close: () => void; entry?: AssistantEntry;
  currentAttachments: () => AssistantAttachment[]; openReference: (target: Target) => void; afterApply: () => void; requestBefore?: object;
}) {
  const [width, setWidth] = useLayoutPreference("assistantWidth", 420, (value) => within(value, 320, 650));
  const [list, setList] = useState<HistoryPage>();
  const [chat, setChat] = useState<AssistantChat>();
  const [history, setHistory] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const { consent, disclosure } = useSharing(list?.settings, attachments.length ? "chat:context" : "chat");
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<Pick<HistoryPage, "chats" | "next">>();
  const [model, setModel] = useState("");
  const [editTurn, setEditTurn] = useState<AssistantTurn>();
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [picker, setPicker] = useState(false);
  const [kind, setKind] = useState<ReferenceKind>("request");
  const [resource, setResource] = useState("");
  const [caseId, setCaseId] = useState("");
  const [cases, setCases] = useState<Resource[]>([]);
  const [excerptKind, setExcerptKind] = useState<"source" | "openapi">("source");
  const [excerpt, setExcerpt] = useState("");
  const [manage, setManage] = useState<"rename" | "delete">();
  const [title, setTitle] = useState("");
  const [review, setReview] = useState<{ turn: string; proposal: AssistantProposal }>();
  const [proposalText, setProposalText] = useState("");
  const [proposalName, setProposalName] = useState("");
  const [approved, setApproved] = useState(false);
  const [pendingTurn, setPendingTurn] = useState("");
  const [streamText, setStreamText] = useState("");
  const [failedSend, setFailedSend] = useState(false);
  const running = useRef<PendingReply | null>(null);
  const lastSend = useRef<{ text: string; operation: string; fromTurn?: string; attachments: AssistantAttachment[]; model: string } | undefined>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const followThread = useRef(true);
  const consumedEntry = useRef<number | undefined>(undefined);
  const query = (params: Record<string, string> = {}) => "assistant?" + new URLSearchParams({ project: projectId, ...params });
  const permitted = Boolean(list?.settings.available && list.models?.some(({ id }) => id === model));

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    teamRequest<HistoryPage>("assistant?" + new URLSearchParams({ project: projectId, models: "1" }), "GET", undefined, controller.signal, workspaceId)
      .then((data) => {
        if (controller.signal.aborted) return;
        setList(data);
        setModel((old) => data.models?.some(({ id }) => id === old) ? old : data.settings.model || "");
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [open, projectId, retry, workspaceId]);
  useEffect(() => () => { running.current?.controller.abort(); }, []);
  useEffect(() => {
    if (!open || !history || !search.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      teamRequest<HistoryPage>("assistant?" + new URLSearchParams({ project: projectId, q: search }), "GET", undefined, controller.signal, workspaceId)
        .then((data) => { if (!controller.signal.aborted) setMatches(data); })
        .catch((cause) => { if (!controller.signal.aborted) setError(message(cause)); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, history, search, projectId, workspaceId]);
  const suiteId = picker && kind === "suite" ? resource : "";
  useEffect(() => {
    if (!suiteId) return;
    const controller = new AbortController();
    teamRequest<{ cases: Resource[] }>(`assistant?${new URLSearchParams({ project: projectId, cases: suiteId })}`, "GET", undefined, controller.signal, workspaceId)
      .then((data) => { if (!controller.signal.aborted) setCases(data.cases); })
      .catch((cause) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [projectId, suiteId, workspaceId]);
  useEffect(() => {
    if (!open || !entry || entry.at === consumedEntry.current || pendingTurn) return;
    const frame = requestAnimationFrame(() => {
      consumedEntry.current = entry.at;
      if (!entry.prompt && !entry.attachments?.length) { input.current?.focus({ preventScroll: true }); return; }
      if (entry.prompt) setPrompt(entry.prompt);
      setAttachments(entry.attachments?.slice(0, maxAssistantAttachments) ?? []);

      setEditTurn(undefined);
      input.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [entry, open, pendingTurn]);
  useEffect(() => {
    if (open && thread.current && followThread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [chat?.id, chat?.version, open, pendingTurn, streamText]);

  useEffect(() => {
    const field = input.current;
    if (!field || !open) return;
    field.style.height = "auto";
    field.style.height = Math.min(140, field.scrollHeight + 2) + "px";
  }, [prompt, open]);

  function post<T>(body: object) { return teamRequest<T>("assistant", "POST", { projectId, ...body }, undefined, workspaceId); }
  function update(value: AssistantChat) {
    setChat(value);
    const item = { id: value.id, title: value.title, version: value.version, updatedAt: value.updatedAt };
    setList((before) => before && ({ ...before, chats: [item, ...before.chats.filter(({ id }) => id !== item.id)] }));
  }
  function resetComposer() {
    setPrompt(""); setAttachments([]); setEditTurn(undefined); setFailedSend(false); lastSend.current = undefined;
  }
  async function newChat() {
    if (running.current || working) return;
    setWorking(true); setError(""); setStatus("");
    try { const { chat } = await post<{ chat: AssistantChat }>({ action: "create" }); update(chat); resetComposer(); setHistory(false); input.current?.focus(); }
    catch (cause) { setError(message(cause)); }
    finally { setWorking(false); }
  }
  async function openChat(id: string) {
    if (working || running.current) return;
    setWorking(true); setError(""); setStatus("");
    try { const { chat } = await teamRequest<{ chat: AssistantChat }>(query({ id }), "GET", undefined, undefined, workspaceId);
      followThread.current = true;
      update(chat); resetComposer(); setHistory(false); }
    catch (cause) { setError(message(cause)); }
    finally { setWorking(false); }
  }
  async function more() {
    const next = search.trim() ? matches?.next : list?.next;
    if (!next || working) return;
    setWorking(true);
    try {
      const data = await teamRequest<HistoryPage>(query({ cursor: next, q: search }), "GET", undefined, undefined, workspaceId);
      if (search.trim()) {
        setMatches((before) => before && ({ next: data.next, chats: [...before.chats, ...data.chats] }));
        return;
      }
      setList((before) => before && ({ ...before, ...data, models: before.models, chats: [...before.chats, ...data.chats.filter((item) => !before.chats.some(({ id }) => id === item.id))] }));
    } catch (cause) { setError(message(cause)); }
    finally { setWorking(false); }
  }
  function stop() {
    const pending = running.current;
    if (!pending || pending.controller.signal.aborted) return;
    setStatus("Stopping…");
    if (pending.chatId) pending.stop = post({ action: "stop", id: pending.chatId, operation: pending.operation }).then(() => true, () => false);
    pending.controller.abort();
  }

  async function send(text: string, fromTurn?: string, resuming = false) {
    if (!text.trim() || !permitted || !consent || running.current || working) return;
    const operation = resuming && lastSend.current?.text === text && lastSend.current.fromTurn === fromTurn &&
      lastSend.current.attachments === attachments && lastSend.current.model === model ? lastSend.current.operation : crypto.randomUUID();
    const controller = new AbortController();
    const pending: PendingReply = { operation, controller };
    running.current = pending;
    lastSend.current = { text, fromTurn, operation, attachments, model };
    followThread.current = true;
    setPendingTurn(text); setStreamText(""); setStatus("Preparing authorized context"); setError(""); setFailedSend(false);
    try {
      const current = chat ?? (await post<{ chat: AssistantChat }>({ action: "create" })).chat;
      pending.chatId = current.id;
      if (!chat) update(current);
      const body = JSON.stringify({ action: "send", projectId, id: current.id, version: current.version, operation, fromTurn,
        prompt: text, attachments: attachments.map(compactAttachment), model, consent });
      if (new TextEncoder().encode(body).length > 192 * 1024) throw new Error("These attachments are too large together. Remove some context and try again.");
      const response = await fetch("/api/workspace/assistant", { method: "POST", signal: controller.signal,
        headers: { ...studioClientHeaders(), [workspaceHeader]: workspaceId },
        body,
      });
      await readEvents(response, controller.signal, (event) => {
        if (event.type === "progress") setStatus(event.stage);
        if (event.type === "preview") setStreamText((before) => event.append ? before + event.text : event.text);
        if (event.type === "result") { update(event.chat); setPrompt(""); setEditTurn(undefined); lastSend.current = undefined; setStatus(""); }
      });
    } catch (cause) {
      if (controller.signal.aborted) {
        const stopped = pending.stop ? await pending.stop : true;
        setStatus(stopped ? "Generation stopped." : "Stopped receiving the reply. Studio could not confirm server cancellation.");
      }
      else { setError(message(cause)); setStatus(""); setFailedSend(true); setRetry((value) => value + 1); }
    } finally {
      running.current = null;
      setPendingTurn("");
      setStreamText("");
      void teamRequest<HistoryPage>(query(), "GET", undefined, undefined, workspaceId).then(({ settings }) => {
        setList((before) => before && ({ ...before, settings }));
      }).catch(() => {});
    }
  }

  function add(item: AssistantAttachment) {
    if (attachments.length >= maxAssistantAttachments) { setError("Remove an attachment before adding another."); return; }
    setAttachments((before) => before.some((old) => keyOf(item) === keyOf(old)) ? before : [...before, item]);

  }
  async function showPicker() {
    setPicker(true);
    try {
      if (!catalog) setCatalog((await teamRequest<{ catalog: Catalog }>(query({ catalog: "1" }), "GET", undefined, undefined, workspaceId)).catalog);
    } catch (cause) { setError(message(cause)); }
  }
  async function changeConversation(event: FormEvent) {
    event.preventDefault();
    if (!chat || !manage || working || running.current) return;
    setWorking(true); setError("");
    try {
      const data = await post<{ chat?: AssistantChat; deleted?: boolean }>({ action: manage, id: chat.id, version: chat.version, title });
      if (data.chat) update(data.chat);
      if (data.deleted) {
        setList((before) => before && ({ ...before, chats: before.chats.filter(({ id }) => id !== chat.id) }));
        setChat(undefined); resetComposer();
      }
      setManage(undefined);
    } catch (cause) { setError(message(cause)); }
    finally { setWorking(false); }
  }
  async function proposalAction(turn: string, proposal: AssistantProposal, action: "apply" | "dismiss" | "restore" | "review-tests") {
    if (!chat || working || running.current) return;
    setWorking(true); setError("");
    try {
      const data = await post<{ chat: AssistantChat; result?: Target; reviewDraftId?: string }>({ action, id: chat.id, version: chat.version, turnId: turn, proposalId: proposal.id,
        ...((action === "apply" || action === "review-tests") && { proposal: parseJson(proposalText), name: proposalName, confirm: approved }) });
      update(data.chat);
      if (data.result) { setStatus(`${data.result.name} saved as a new project resource.`); afterApply(); }
      if (data.reviewDraftId) {
        window.dispatchEvent(new CustomEvent("studio:ai-review-created", { detail: projectId }));
        setStatus("Saved to Testing → AI generation → Generation history. Review the cases there to add them to a suite.");
      }
      setReview(undefined);
    } catch (cause) { setError(message(cause)); }
    finally { setWorking(false); }
  }
  function editMessage(turn: AssistantTurn) {
    setEditTurn(turn); setPrompt(turn.user);
    setAttachments(turn.attachments.flatMap((item) => item.id && kinds.includes(item.kind as ReferenceKind) ?
      [{ kind: item.kind as ReferenceKind, id: item.id, caseId: item.caseId, name: item.name }] : []));
    input.current?.focus();
  }
  const busy = working || Boolean(pendingTurn);
  return <div className="dp-assistant-host" hidden={!open} style={{ width }} aria-hidden={!open || undefined}>
    <Divider axis="x" reverse label="Resize Assistant" value={width} min={320} max={650} onChange={setWidth} reset={() => setWidth(420)} />
    <aside className="dp-assistant" aria-label="AI Testing Assistant">
      <header className="dp-assistant-header"><div><MessageSquare size={16} aria-hidden="true" /><h2>Studio AI</h2></div>
        <div><Button variant="quiet" title="New chat" aria-label="New chat" disabled={busy || !list} onClick={() => void newChat()}><Plus size={15} /></Button>
          <Button variant="quiet" title="Chat history" aria-label="Chat history" aria-pressed={history} onClick={() => setHistory(!history)}><History size={15} /></Button>
          {chat && <ActionMenu label="Conversation options" actions={[
            { label: "Rename chat", disabled: busy, run: () => { setTitle(chat.title); setManage("rename"); } },
            { label: "Delete chat", danger: true, disabled: busy, run: () => setManage("delete") },
          ]} />}
          <Button variant="quiet" aria-label="Close Assistant" title="Close Assistant" onClick={close}><X size={15} /></Button></div>
      </header>
      <div className="dp-assistant-thread" ref={thread} onScroll={(event) => {
        const pane = event.currentTarget;
        followThread.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 65;
      }}>
        {!list && !error && <LoadingState>Loading conversations…</LoadingState>}
        {history && <section className="dp-assistant-history" aria-label="Conversation history">
          <SearchField label="Search conversations" value={search} onChange={(value) => { setSearch(value); setMatches(undefined); setError(""); }} />
          {search.trim() && !matches && !error && <LoadingState>Searching conversations…</LoadingState>}
          {(search.trim() ? matches : list)?.chats.map((item) => <button type="button" className="dp-text-button" key={item.id} disabled={busy}
            aria-current={chat?.id === item.id ? "true" : undefined} onClick={() => void openChat(item.id)}>{item.title}</button>)}
          {(search.trim() ? matches : list)?.chats.length === 0 && <p>{search ? "No matching conversations." : "No conversations in this project yet."}</p>}
          {(search.trim() ? matches : list)?.next && <Button disabled={busy} onClick={() => void more()}>Load older chats</Button>}
        </section>}
        {list?.settings.available && !permitted && !list.modelError && <Notice>No compatible model is available. Check AI settings.</Notice>}
        {list?.modelError && <Notice tone="error">{list.modelError}</Notice>}
        {list && permitted && !chat?.turns.length && !pendingTurn && <div className="dp-assistant-empty"><h3>How can I help test this API?</h3>
          <p>Attach a request, a failed test or a workflow. Review the context before sharing.</p>
          {["Suggest assertions for this response", "Explain a failed test", "Find edge cases for this request"].map((suggestion) => <Button key={suggestion} variant="quiet" onClick={() => { setPrompt(suggestion); input.current?.focus(); }}>{suggestion}</Button>)}</div>}
        {chat?.turns.map((turn) => <article key={turn.id} className="dp-assistant-turn">
          <div className="dp-assistant-user"><p>{turn.user}</p>
            <div className="dp-assistant-meta"><span>You</span><Button variant="quiet" disabled={busy} onClick={() => editMessage(turn)}>Edit message</Button></div>
          </div>
          <div className="dp-assistant-answer">
            <div className="dp-assistant-meta"><strong>Studio AI</strong><CopyButton text={turn.answer} label="Copy answer" /></div>
            <AssistantMarkdown text={turn.answer} />
            {turn.attachments.length > 0 && <div className="dp-assistant-chips" aria-label="Shared context references">
              {turn.attachments.map((item, index) => item.id && kinds.includes(item.kind as ReferenceKind)
                ? <Button key={index} variant="quiet" title={item.name} onClick={() => openReference({ kind: item.kind as ReferenceKind, id: item.id!, name: item.name })}>{item.name}</Button>
                : <span key={index}>{item.name}</span>)}</div>}
            {turn.proposals.map((proposal) => <div key={proposal.id} className="dp-assistant-proposal">
              <strong>{proposal.title}</strong><small>{proposal.kind}{proposal.state && ` · ${proposal.state}`}</small>
              {proposal.summary && <p>{proposal.summary}</p>}
              {proposal.reviewDraftId && <p className="dp-help-line">Available in AI generation history</p>}
              <div>
                {proposal.result ? <Button onClick={() => openReference(proposal.result!)}>Open saved resource</Button>
                  : proposal.state === "dismissed" ? <Button disabled={busy} onClick={() => void proposalAction(turn.id, proposal, "restore")}>Undo dismissal</Button>
                    : <><Button disabled={busy} onClick={() => { setReview({ turn: turn.id, proposal }); setProposalText(JSON.stringify(proposal.data, null, 2)); setProposalName(proposal.title); setApproved(false); setError(""); }}>Review proposal</Button>
                      <Button variant="quiet" disabled={busy} onClick={() => void proposalAction(turn.id, proposal, "dismiss")}>Dismiss</Button></>}
              </div>
            </div>)}
            {chat?.turns.at(-1)?.id === turn.id && <Button variant="quiet" disabled={busy || !permitted} onClick={() => {
              editMessage(turn); setStatus("Regeneration uses the selected context and replaces this reply when it completes.");
            }}>Regenerate</Button>}
          </div>
        </article>)}
        {pendingTurn && <article className="dp-assistant-turn"><div className="dp-assistant-user"><p>{pendingTurn}</p></div>
          <div className="dp-assistant-answer">{streamText && <div aria-label="Assistant reply in progress"><AssistantMarkdown text={streamText} /></div>}
            <LoadingState>{status || "Waiting for the Assistant…"}</LoadingState></div></article>}
      </div>
      <form className="dp-assistant-compose" onSubmit={(event) => { event.preventDefault(); void send(prompt, editTurn?.id); }}>
        {!review && !manage && error && <Notice tone="error" action={!list ? <Button onClick={() => setRetry((value) => value + 1)}>Retry loading</Button> : undefined}>{error}</Notice>}
        {status && !pendingTurn && <p role="status">{status}</p>}
        {editTurn && <div className="dp-assistant-composer-line"><span>Editing or regenerating this message replaces its reply and later turns.</span>
          <Button variant="quiet" disabled={busy} onClick={resetComposer}>Cancel edit</Button></div>}
        {attachments.length > 0 && <div className="dp-assistant-chips" aria-label="Context to share">{attachments.map((item) => <span key={keyOf(item)} title={item.name}>
          {item.name ?? assistantLabels[item.kind]}<Button variant="quiet" disabled={busy} aria-label={`Remove ${item.name ?? assistantLabels[item.kind]}`} onClick={() => {
            setAttachments((old) => old.filter((entry) => keyOf(entry) !== keyOf(item)));
          }}><X size={12} /></Button></span>)}</div>}
        <label className="sr-only" htmlFor="dp-assistant-message">Message Assistant</label>
        <textarea id="dp-assistant-message" ref={input} className="studio-control" value={prompt} rows={1} maxLength={maxAssistantPrompt}
          disabled={busy} placeholder="Ask about this API…" onChange={(event) => { setPrompt(event.target.value); setFailedSend(false); }}
          onKeyDown={(event) => { if (!event.shiftKey && event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void send(prompt, editTurn?.id); } }} />
        <div className="dp-assistant-composer-line">
          <Button disabled={busy} onClick={() => void showPicker()}><Paperclip size={15} />Attach context</Button>
          {disclosure}
          {pendingTurn ? <Button disabled={status === "Stopping…"} onClick={stop}>Stop generation</Button> : <Button variant="primary" type="submit"
            disabled={!permitted || busy || !list?.models?.some(({ id }) => id === model) || !consent || !prompt.trim()}>{editTurn ? "Send revision" : "Send"}</Button>}
          {failedSend && !pendingTurn && <Button disabled={!consent || busy} onClick={() => {
            const previous = lastSend.current;
            if (previous) void send(previous.text, previous.fromTurn, true);
          }}>Retry</Button>}
        </div>
        {list && <details className="dp-ai-quota"><summary className="dp-disclosure"><ChevronRight size={14} />Usage · {list.settings.requests}/{list.settings.limit} today</summary>
          <small>Account {list.settings.accountRequests}/{list.settings.accountLimit} in the last minute. Deployment allows {list.settings.deploymentLimit} per UTC day and {list.settings.concurrencyLimit} concurrent requests. Provider limits apply separately.</small></details>}
      </form>
      {picker && <Dialog title="Attach context" description="Select resources to share. Studio sends reduced evidence from selected items." close={() => setPicker(false)} restoreFocus>
        <div className="dp-assistant-picker">
          {currentAttachments().map((item) => <Button key={keyOf(item)} onClick={() => add(item)}>{item.name ?? assistantLabels[item.kind]}</Button>)}
          <label className="dp-field">Resource type<select aria-label="Resource type" className="studio-control" value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); setResource(""); setCaseId(""); setCases([]); }}>
            {kinds.map((item) => <option key={item} value={item}>{assistantLabels[item]}</option>)}</select></label>
          <label className="dp-field">Resource<select aria-label="Resource" className="studio-control" value={resource} onChange={(event) => { setResource(event.target.value); setCaseId(""); setCases([]); }}>
            <option value="">Choose a resource</option>{catalog?.[resourceKey[kind]].map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
          {kind === "suite" && resource && <label className="dp-field">Test case<select aria-label="Test case" className="studio-control" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
            <option value="">Entire suite</option>{cases.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
          <Button disabled={!resource} onClick={() => {
            const name = cases.find(({ id }) => id === caseId)?.name ?? catalog?.[resourceKey[kind]].find(({ id }) => id === resource)?.name;
            add({ kind, id: resource, name, ...(caseId && { caseId }) }); setResource(""); setCaseId(""); setCases([]);
          }}>Add resource</Button>
          <label className="dp-field">Pasted context type<select className="studio-control" value={excerptKind} onChange={(event) => setExcerptKind(event.target.value as typeof excerptKind)}>
            <option value="source">Source code excerpt</option><option value="openapi">OpenAPI JSON or YAML</option></select></label>
          <JsonEditor label="Source or specification" value={excerpt} onChange={setExcerpt} compact validateWhileEditing={false} />
          <Button disabled={!excerpt.trim()} onClick={() => { add({ kind: excerptKind, value: excerpt }); setExcerpt(""); }}>Add excerpt</Button>
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" onClick={() => setPicker(false)}>Done</Button>
        </div>
      </Dialog>}
      {manage && <Dialog title={manage === "rename" ? "Rename conversation" : "Delete conversation"} close={() => setManage(undefined)} locked={working} restoreFocus>
        <form onSubmit={(event) => void changeConversation(event)} className="dp-assistant-picker">
          {manage === "rename" ? <label className="dp-field">Conversation title<input className="studio-control" value={title}
            maxLength={100} required onChange={(event) => setTitle(event.target.value)} /></label> :
            <p>Delete {chat?.title} and its saved messages?</p>}
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" disabled={working}>{manage === "rename" ? "Save title" : "Delete chat"}</Button>
        </form>
      </Dialog>}
      {review && <Dialog title="Review Assistant proposal" description="Applying saves a new native resource. Review destinations and assertions before running anything."
        close={() => setReview(undefined)} locked={working} restoreFocus>
        <div className="dp-assistant-picker">
          <p>{review.proposal.summary}</p>
          {review.proposal.kind === "request" && requestBefore && <details open><summary>Method and URL changes</summary>
            <div className="dp-assistant-diff" aria-label="Request differences"><del className="dp-diff-remove"><code>{JSON.stringify(requestBefore, null, 2)}</code></del>
              <ins className="dp-diff-add"><code>{requestTarget(proposalText)}</code></ins></div>
          </details>}
          <label className="dp-field">Resource name<input className="studio-control" maxLength={100} value={proposalName} onChange={(event) => {
            setProposalName(event.target.value); setApproved(false);
          }} /></label>
          <JsonEditor label="Proposed native definition" value={proposalText} onChange={(value) => { setProposalText(value); setApproved(false); }} />
          <label className="dp-check"><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} /> I reviewed the proposed resource.</label>
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" disabled={!approved || working || !proposalName.trim()} onClick={() => void proposalAction(review.turn, review.proposal, "apply")}>Apply to project</Button>
          {(review.proposal.kind === "tests" || review.proposal.kind === "assertions") && !review.proposal.reviewDraftId && <Button
            disabled={!approved || working} onClick={() => void proposalAction(review.turn, review.proposal, "review-tests")}>Save for AI test review</Button>}
        </div>
      </Dialog>}
    </aside>
  </div>;
}
