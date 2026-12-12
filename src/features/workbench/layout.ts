/** Purpose: Handles workbench layout preferences and unsaved-page protection. */

import { useEffect, useRef, useState, type RefObject } from "react";
import type { AutoSavePreference } from "./auto-save";

type LayoutPreferences = {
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
  const [value, setValue] = useState(initial);
  const storageKey = `studio.${namespace}.layout.${key}`;
  const validate = useRef(valid);
  const userChanged = useRef(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (userChanged.current) return;
      try {
        const raw = localStorage.getItem(storageKey);
        const stored: unknown = raw === null ? undefined : JSON.parse(raw);
        if (validate.current(stored)) setValue(stored as LayoutPreferences[K]);
      } catch { /* Storage may be unavailable in this browser. */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [storageKey]);
  useEffect(() => {
    if (!userChanged.current) return;
    try { localStorage.setItem(storageKey, JSON.stringify(value)); }
    catch { /* Keep the preference in memory when storage is unavailable. */ }
  }, [storageKey, value]);
  return [value, (next: LayoutPreferences[K]) => { userChanged.current = true; setValue(next); }] as const;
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

