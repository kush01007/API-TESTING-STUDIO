/** Purpose: Handles workbench layout preferences and unsaved-page protection. */

import { useEffect, useRef, useState, type RefObject } from "react";
import type { AutoSavePreference } from "./auto-save";

type LayoutPreferences = {
  executionTarget: string;
  assistantWidth: number;
  projectView: "list" | "grid";
  explorerWidth: number;
  split: number;
  explorer: "auto" | "closed";
  panels: "split" | "request-collapsed" | "response-collapsed";
  autoSave: AutoSavePreference;
  collapsedFolders: string[];
};

export function useLayoutPreference<K extends keyof LayoutPreferences>(
  key: K, initial: LayoutPreferences[K], valid: (value: unknown) => boolean, namespace = "workbench",
) {
  const storageKey = `studio.${namespace}.layout.${key}`;
  const [preference, setPreference] = useState<{ key: string; value: LayoutPreferences[K] }>();
  const value = preference?.key === storageKey ? preference.value : initial;
  const validate = useRef(valid);
  const pendingRead = useRef<number>(undefined);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const legacyKey = key === "collapsedFolders" || key === "executionTarget" ? undefined : `studio.workbench.layout.${key}`;
        const raw = localStorage.getItem(storageKey) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
        const stored: unknown = raw === null ? undefined : JSON.parse(raw);
        if (validate.current(stored)) {
          setPreference({ key: storageKey, value: stored as LayoutPreferences[K] });
          return;
        }
        if (key === "executionTarget" && raw !== null) return;
      } catch { return; }
      // Until the scoped target is known, do not send a local request to the cloud.
      if (key === "executionTarget") setPreference({ key: storageKey, value: "cloud" as LayoutPreferences[K] });
    });
    pendingRead.current = frame;
    return () => cancelAnimationFrame(frame);
  }, [storageKey, key]);
  return [value, (next: LayoutPreferences[K]) => {
    if (pendingRead.current !== undefined) cancelAnimationFrame(pendingRead.current);
    setPreference({ key: storageKey, value: next });
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { /* Keep the preference in memory when storage is unavailable. */ }
  }, preference?.key === storageKey] as const;
}

export function within(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export function useUnsavedPage(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

export function focusResult(target: RefObject<HTMLElement | null>) {
  requestAnimationFrame(() => {
    const element = target.current;
    if (!element?.getClientRects().length) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
  });
}

