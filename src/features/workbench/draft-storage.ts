/** Purpose: Stores only bounded recovery projections and clears them when account access changes. */

import type { recoverySnapshot } from "./draft-recovery";

const database = "studio-workbench-recovery";
const lifetime = 24 * 60 * 60 * 1000;
const maxScopes = 24;
const tabKey = "studio.workbench:recoveryTab";
export const accountChange = "studio.account-change";
type RecordEntry = { key: string; time: number; version: 1; snapshot: ReturnType<typeof recoverySnapshot> };

function openStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "key" });
    request.onerror = () => reject(request.error);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Recovery unavailable.")); };
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

async function updateStore<T>(update: (store: IDBObjectStore, entries: RecordEntry[]) => T) {
  const db = await openStore();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite");
      const store = tx.objectStore("drafts");
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
      const request = store.getAll(undefined, maxScopes + 1);
      request.onsuccess = () => {
        const rows = request.result as RecordEntry[];
        const now = Date.now();
        const valid = rows.filter((row) => {
          if (row.version === 1 && typeof row.key === "string" && Number.isSafeInteger(row.time) && row.time <= now && row.time > now - lifetime) return true;
          store.delete(row.key);
          return false;
        });
        value = update(store, valid.sort((a, b) => b.time - a.time));
      };
    });
  } finally { db.close(); }
}

function tabScope(key: string) {
  let id = sessionStorage.getItem(tabKey);
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    id = crypto.randomUUID();
    sessionStorage.setItem(tabKey, id);
  }
  return key + ":" + id;
}

export async function loadRecovery(scope: string) {
  const newTab = !sessionStorage.getItem(tabKey);
  const key = tabScope(scope);
  return updateStore((_, entries) => {
    const own = entries.find((row) => row.key === key);
    // New tabs can recover the latest scoped draft after accidental closure.
    return (own ?? (newTab ? entries.find((row) => row.key.startsWith(scope + ":")) : undefined))?.snapshot;
  });
}

export async function saveRecovery(scope: string, snapshot: ReturnType<typeof recoverySnapshot>) {
  const key = tabScope(scope);
  await updateStore((store, entries) => {
    if (!snapshot.items.length) { store.delete(key); return; }
    for (const row of entries.filter((item) => item.key !== key).slice(maxScopes - 1)) store.delete(row.key);
    store.put({ key, version: 1, time: Date.now(), snapshot } satisfies RecordEntry);
  });
}

export async function clearRecovery(prefix: string) {
  if (prefix === "studio.workbench:") {
    try { indexedDB.deleteDatabase(database); } catch { /* Storage is unavailable. */ }
    return;
  }
  await updateStore((store, entries) => {
    for (const row of entries) if (row.key.startsWith(prefix)) store.delete(row.key);
  }).catch(() => {});
}

export function clearWorkspaceState(prefix: string) {
  for (const storage of ["sessionStorage", "localStorage"] as const) {
    try {
      const browser = window[storage];
      for (const key of Object.keys(browser)) if (key.startsWith(prefix) && !key.endsWith(".layout.executionTarget")) browser.removeItem(key);
    } catch { /* Storage can be disabled independently of IndexedDB. */ }
  }
  return clearRecovery(prefix);
}

export async function invalidateAccountState() {
  try { localStorage.setItem(accountChange, crypto.randomUUID()); } catch { /* Other tabs revalidate on focus. */ }
  await clearWorkspaceState("studio.workbench:");
}

export function checkAccountState(account: string) {
  try {
    const previous = localStorage.getItem("studio.account");
    if (previous && previous !== account) void invalidateAccountState();
    localStorage.setItem("studio.account", account);
  } catch { /* Recovery keys still include the authenticated account. */ }
}
