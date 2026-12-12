/** Purpose: Runs timed simulations and scopes layout preferences to the design preview. */

import { useEffect, useRef, useState } from "react";
import { useLayoutPreference as usePreference } from "@/features/workbench/layout";
export { focusResult, useUnsavedPage, within } from "@/features/workbench/layout";
export function useLayoutPreference<K extends Parameters<typeof usePreference>[0]>(key: K, initial: Parameters<typeof usePreference<K>>[1], valid: (value: unknown) => boolean) {
  return usePreference(key, initial, valid, "design-preview");
}

export function useSimulation() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  function start(total: number, complete: () => void) {
    if (timer.current !== undefined) return;
    setProgress(1);
    function wait(step: number) {
      timer.current = setTimeout(() => {
        if (step < total) {
          setProgress(step + 1);
          wait(step + 1);
        } else {
          timer.current = undefined;
          setProgress(null);
          complete();
        }
      }, 350);
    }
    wait(1);
  }
  function cancel() {
    clearTimeout(timer.current);
    timer.current = undefined;
    setProgress(null);
  }
  return { progress, start, cancel };
}
