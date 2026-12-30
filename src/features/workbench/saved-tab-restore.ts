/** Purpose: Restores account-scoped saved request tabs without dropping retryable references. */

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { teamRequest, WorkspaceRequestError } from "@/features/workspace/team-client";
import type { SavedRequest } from "@/features/workspace/workspace-data";
import { savedTabReferences, tabFromSaved, type RequestTab } from "./request-tabs";
import { loadRecovery } from "./draft-storage";
import { recoverDrafts } from "./draft-recovery";

type References = NonNullable<ReturnType<typeof savedTabReferences>>;
type RestoreState = { order: References; retryable: string[]; denied?: boolean };

function restoredReferences(open: References, previous: References, retryable: string[]): References {
  const ids = [...open.ids];
  const unresolved = new Set(retryable);
  for (const [index, id] of previous.ids.entries()) {
    if (!unresolved.has(id) || ids.includes(id)) continue;
    ids.splice(Math.min(index, ids.length), 0, id);
  }
  const retained = ids.slice(0, 50);
  const activeId = open.activeId ?? (previous.activeId && unresolved.has(previous.activeId) ? previous.activeId : undefined);
  return { ids: retained, ...(activeId && retained.includes(activeId) ? { activeId } : {}) };
}

function readReferences(key: string, oldPersonalKey?: string) {
  try {
    return savedTabReferences(JSON.parse(localStorage.getItem(key) ?? (oldPersonalKey ? localStorage.getItem(oldPersonalKey) : null) ?? "null"));
  } catch { return undefined; }
}

export function useSavedTabRestore({ accountId, workspaceId, projectId, catalogPending, open, onRestore, draftScope }: {
  draftScope?: string;
  accountId: string; workspaceId?: string; projectId?: string; catalogPending: boolean;
  open: References; onRestore: (tabs: RequestTab[], activeId?: string, conflict?: boolean) => void;
}) {
  const key = workspaceId && projectId ? `studio.workbench:${accountId}:${workspaceId}:${projectId}.openTabs` : undefined;
  const completed = useRef(new Map<string, RestoreState>());
  const closedDuringRestore = useRef(new Map<string, Set<string>>());
  const [retryVersion, setRetryVersion] = useState(0);
  const [result, setResult] = useState<{ key: string; state: RestoreState }>();
  const openState = JSON.stringify(open);
  const getOpen = useEffectEvent(() => open);
  const restore = useEffectEvent(onRestore);

  useEffect(() => {
    if (!key || !workspaceId || !projectId || catalogPending) return;
    const previous = completed.current.get(key);
    if (previous && !previous.retryable.length) { setResult({ key, state: previous }); return; }
    const controller = new AbortController();
    const references = previous?.order ?? readReferences(key, workspaceId === accountId
      ? `studio.workbench:${workspaceId}:${projectId}.openTabs` : undefined) ?? { ids: [] };
    const opened = new Set(getOpen().ids);
    const closed = new Set<string>();
    const closedByScope = closedDuringRestore.current;
    closedByScope.set(key, closed);
    const ids = (previous?.retryable ?? references.ids).filter((id) => !opened.has(id));
    void (async () => {
      const retryable: string[] = [];
      const tabs: RequestTab[] = [];
      let denied = false;
      if (ids.length) {
        try {
          const query = new URLSearchParams({ projectId, lookup: "tabs" });
          for (const id of ids) query.append("requestId", id);
          const { requests } = await teamRequest<{ requests: SavedRequest[] }>("requests?" + query, "GET", undefined, controller.signal, workspaceId);
          if (controller.signal.aborted) return;
          tabs.push(...requests.map((request) => tabFromSaved(projectId, request)));
        } catch (error) {
          if (controller.signal.aborted) return;
          denied = error instanceof WorkspaceRequestError && [401, 403].includes(error.status);
          const terminal = error instanceof WorkspaceRequestError &&
            (error.code === "request-missing" || error.code === "request-inaccessible" || error.status === 403);
          if (!terminal && !denied) retryable.push(...ids);
        }
      }
      if (controller.signal.aborted) return;
      // Recover only after the server confirmed this scope and returned the latest saved revisions.
      const snapshot = draftScope && !denied && !retryable.length ? await loadRecovery(draftScope).catch(() => undefined) : undefined;
      if (controller.signal.aborted) return;
      const recovered = recoverDrafts(snapshot, projectId, tabs);
      const state = { order: references, denied, retryable: retryable.filter((id) => !closed.has(id)) };
      completed.current.set(key, state);
      if (!denied) restore(recovered.tabs.filter((tab) => !closed.has(tab.id)), recovered.activeId ?? references.activeId, recovered.conflict);
      setResult({ key, state });
    })();
    return () => {
      controller.abort();
      if (closedByScope.get(key) === closed) closedByScope.delete(key);
    };
  }, [accountId, workspaceId, projectId, key, catalogPending, retryVersion, draftScope]);

  useEffect(() => {
    if (!key) return;
    const prior = completed.current.get(key);
    if (!prior) return;
    try { localStorage.setItem(key, JSON.stringify(restoredReferences(JSON.parse(openState), prior.order, prior.retryable))); }
    catch { /* The open request documents stay in memory. */ }
  }, [key, openState, result]);

  return {
    loading: !!key && result?.key !== key,
    denied: result?.key === key && result?.state.denied,
    retryable: result?.key === key ? result?.state.retryable.filter((id) => !open.ids.includes(id)).length ?? 0 : 0,
    retry: () => setRetryVersion((version) => version + 1),
    closeDuringRestore(ids: string[]) {
      if (!key) return;
      for (const id of ids) closedDuringRestore.current.get(key)?.add(id);
      const prior = completed.current.get(key);
      if (prior) prior.retryable = prior.retryable.filter((id) => !ids.includes(id));
    },
  };
}
