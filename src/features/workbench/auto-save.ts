/** Purpose: Schedules revision-checked saves from editor and window lifecycle events. */

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { currentSaveFailure, isDirty, type RequestTab } from "./request-tabs";

export const autoSaveOptions = [
  { value: "afterDelay", label: "After Delay" },
  { value: "onFocusChange", label: "On Focus Change" },
  { value: "onWindowChange", label: "On Window Change" },
  { value: "off", label: "Off" },
] as const;
export type AutoSavePreference = { mode: (typeof autoSaveOptions)[number]["value"]; delay: number };
export const defaultAutoSave: AutoSavePreference = { mode: "afterDelay", delay: 1000 };
export const maxAutoSaveDelay = 2_147_483_647;

export function validAutoSave(value: unknown): value is AutoSavePreference {
  if (!value || typeof value !== "object" || !("mode" in value) || !("delay" in value)) return false;
  return autoSaveOptions.some(({ value: mode }) => mode === value.mode)
    && typeof value.delay === "number" && Number.isInteger(value.delay) && value.delay >= 0 && value.delay <= maxAutoSaveDelay;
}

export function canAutoSave(tab: RequestTab) {
  return Boolean(tab.saved?.revision && tab.savedId && !tab.recovered && isDirty(tab) && !currentSaveFailure(tab));
}

export function autoSaveDue(tab: RequestTab, preference: AutoSavePreference, triggered?: number) {
  if (!canAutoSave(tab) || preference.mode === "off") return undefined;
  if (preference.mode === "afterDelay") return (tab.editedAt ?? 0) + preference.delay;
  return triggered === tab.revision ? 0 : undefined;
}

/** Portaled request menus are part of the editor's focus region, even under document.body. */
export function requestFocusRegion(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const direct = target.closest(".dp-active-editor");
  if (direct) return direct;
  const menu = target.closest('[role="menu"][id]');
  if (!menu) return null;
  // Compare the ID directly, rather than interpolating an arbitrary selector.
  const trigger = Array.from(document.querySelectorAll('.dp-active-editor [aria-controls]'))
    .find((element) => element.getAttribute("aria-controls") === menu.id);
  return trigger?.closest(".dp-active-editor") ?? null;
}

export function useAutoSave({ tabs, editor, preference, blocked, save }: {
  tabs: RequestTab[]; editor?: RequestTab; preference: AutoSavePreference; blocked: boolean; save: (tab: RequestTab) => void;
}) {
  const [triggers, setTriggers] = useState<{ preference: AutoSavePreference; snapshots: Map<string, number> }>();
  const previousEditor = useRef<string | undefined>(undefined);
  const editorInstance = editor?.instance;
  const trigger = useEffectEvent((mode: AutoSavePreference["mode"], instances?: string[]) => {
    if (preference.mode !== mode) return;
    const snapshots = tabs.filter((tab) => (!instances || instances.includes(tab.instance)) && canAutoSave(tab))
      .map((tab) => [tab.instance, tab.revision] as const);
    if (!snapshots.length) return;
    setTriggers((current) => {
      const pending = new Map(tabs.flatMap(({ instance }) => {
        const revision = current?.preference === preference ? current.snapshots.get(instance) : undefined;
        return revision === undefined ? [] : [[instance, revision] as const];
      }));
      for (const [key, snapshot] of snapshots) pending.set(key, snapshot);
      return { preference, snapshots: pending };
    });
  });

  useEffect(() => {
    const last = previousEditor.current;
    previousEditor.current = editorInstance;
    if (preference.mode === "onFocusChange" && last && last !== editorInstance) trigger("onFocusChange", [last]);
  }, [editorInstance, preference.mode]);

  useEffect(() => {
    if (preference.mode !== "onFocusChange" && preference.mode !== "onWindowChange") return;
    const instance = editorInstance;
    let pendingFocus: number | undefined;
    function leaveEditor(event: FocusEvent) {
      if (!instance) return;
      const region = requestFocusRegion(event.target);
      if (!region) return;
      window.clearTimeout(pendingFocus);
      if (event.relatedTarget instanceof Node) {
        if (requestFocusRegion(event.relatedTarget) !== region) trigger("onFocusChange", [instance]);
      } else {
        pendingFocus = window.setTimeout(() => {
          if (document.hasFocus() && requestFocusRegion(document.activeElement) !== region) trigger("onFocusChange", [instance]);
        }, 0);
      }
    }
    function leaveWindow() { trigger("onWindowChange"); }
    function visibility() { if (document.hidden) leaveWindow(); }
    if (preference.mode === "onFocusChange") document.addEventListener("focusout", leaveEditor);
    else {
      window.addEventListener("blur", leaveWindow);
      document.addEventListener("visibilitychange", visibility);
    }
    return () => {
      window.clearTimeout(pendingFocus);
      document.removeEventListener("focusout", leaveEditor);
      window.removeEventListener("blur", leaveWindow);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [editorInstance, preference.mode]);

  let next: { instance: string; due: number } | undefined;
  if (!blocked) {
    for (const tab of tabs) {
      const due = autoSaveDue(tab, preference, triggers?.preference === preference ? triggers.snapshots.get(tab.instance) : undefined);
      if (due !== undefined && (!next || due < next.due)) next = { instance: tab.instance, due };
    }
  }
  const nextInstance = next?.instance;
  const nextDue = next?.due;
  const run = useEffectEvent((instance: string, due: number) => {
    if (instance !== nextInstance || due !== nextDue) return;
    const tab = tabs.find((item) => item.instance === instance);
    if (!tab) return;
    if (preference.mode !== "afterDelay") setTriggers((current) => {
      if (current?.preference !== preference || !current.snapshots.has(instance)) return current;
      const snapshots = new Map(current.snapshots);
      snapshots.delete(instance);
      return { preference, snapshots };
    });
    save(tab);
  });
  useEffect(() => {
    if (!nextInstance || nextDue === undefined) return;
    const timer = window.setTimeout(() => run(nextInstance, nextDue), Math.max(0, nextDue - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextInstance, nextDue]);
}
