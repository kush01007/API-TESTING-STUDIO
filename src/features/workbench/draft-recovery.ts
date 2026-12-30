/** Purpose: Projects eligible editor changes into a small, untrusted, credential-free recovery format. */

import { HTTP_METHODS, MAX_TIMEOUT_MS } from "@/features/playground/playground-config";
import { newRequestDraft } from "@/features/playground/request-draft";
import { draftKey, isDirty, type RequestTab } from "./request-tabs";

type Snapshot = {
  id: string;
  method: RequestTab["draft"]["method"];
  timeout: string;
  url?: string;
  revision?: string;
};

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const revision = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

// A path or hostname can itself contain a credential. Only fixed public examples and
// common loopback routes are eligible. Saved URLs can instead be reloaded by ID.
function safeUrl(url: string) {
  return url === "" || /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::[1-9]\d{0,4})?|https:\/\/example\.(?:com|org|net))(?:\/(?:api\/)?(?:health|status|users|products|posts|orders|items|ping|test|echo|api)?)?\/?$/.test(url);
}

function valid(item: Snapshot) {
  return item && typeof item.id === "string" && uuid.test(item.id)
    && HTTP_METHODS.includes(item.method) && typeof item.timeout === "string"
    && /^\d{1,6}$/.test(item.timeout) && Number(item.timeout) >= 1 && Number(item.timeout) <= MAX_TIMEOUT_MS
    && (item.url === undefined || typeof item.url === "string" && safeUrl(item.url))
    && (item.revision === undefined ? item.url !== undefined : typeof item.revision === "string" && revision.test(item.revision));
}

export function recoverySnapshot(tabs: RequestTab[], activeId?: string) {
  const items: Snapshot[] = [];
  for (const tab of tabs) {
    if (items.length >= 10 || tab.imported || !isDirty(tab)) continue;
    const { method, timeout, url } = tab.draft;
    const saved = tab.savedId && tab.saved;
    if (!saved && tab.name !== "Untitled request") continue;
    // Match the complete draft, including headers, auth, advanced fields and body.
    // An unchanged server URL never needs to be copied into the browser database.
    const fresh = saved ? tabFromBaseline(tab) : newRequestDraft();
    if (!fresh || draftKey({ name: tab.name, draft: { ...fresh, method, timeout, url } }) !== draftKey(tab)) continue;
    const item: Snapshot = { id: tab.savedId ?? tab.id, method, timeout,
      ...(saved && { revision: saved.revision }), ...(!saved || fresh.url !== url ? { url } : {}) };
    if (valid(item)) items.push(item);
  }
  return { items, activeId: items.find((item) => item.id === activeId)?.id };
}

function tabFromBaseline(tab: RequestTab) {
  if (!tab.baseline || !tab.saved || tab.needsSecrets) return undefined;
  const [name, draft] = JSON.parse(tab.baseline);
  if (name !== tab.name || draft.bodyText || draft.advanced || draft.headers.length || draft.queries.length
      || draft.auth.type !== "none") return undefined;
  return draft as RequestTab["draft"];
}

export function recoverDrafts(value: unknown, projectId: string, saved: RequestTab[]) {
  const state = value as { items?: Snapshot[]; activeId?: string } | undefined;
  const tabs = [...saved];
  const used = new Set<string>();
  let conflict = false;
  if (Array.isArray(state?.items) && state.items.length <= 10) {
    for (const item of state.items) {
      if (!valid(item) || used.has(item.id)) continue;
      const index = tabs.findIndex((tab) => tab.savedId === item.id);
      const tab = tabs[index];
      if (item.revision !== undefined) {
        if (!tab || tab.saved?.revision !== item.revision || !tabFromBaseline(tab)) { conflict = true; continue; }
        tabs[index] = { ...tab, recovered: true, revision: 1, draft: { ...tab.draft, method: item.method,
          timeout: item.timeout, url: item.url ?? tab.draft.url } };
      } else {
        if (index >= 0) continue;
        tabs.push({ id: item.id, instance: crypto.randomUUID(), name: "Untitled request", projectId, revision: 1, recovered: true,
          draft: { ...newRequestDraft(), method: item.method, timeout: item.timeout, url: item.url! } });
      }
      used.add(item.id);
    }
  }
  return { tabs, conflict, activeId: state?.activeId && used.has(state.activeId) ? state.activeId : undefined };
}
