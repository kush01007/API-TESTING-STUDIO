/** Purpose: Renders the approved request utility panel with safe scoped environment metadata. */

import { useId, useLayoutEffect, useRef } from "react";
import { ArrowUpRight, X } from "lucide-react";
import type { EnvironmentDetails } from "@/features/workspace/environment-data";
import { Button, Tabs } from "@/features/playground/workspace-controls";

export type UtilityTab = "tests" | "variables";

export function RequestUtilityPanel({ tab, select, environment, close, showTests }: {
  tab: UtilityTab; select: (tab: UtilityTab) => void; environment?: EnvironmentDetails; close: () => void; showTests: () => void;
}) {
  const group = useId();
  const panel = useRef<HTMLElement>(null);
  const baseUrl = environment?.variables.find((variable) => variable.name === "baseUrl");
  const baseUrlValue = !baseUrl ? "Unset" : !baseUrl.enabled ? "Disabled" : baseUrl.type === "secret"
    ? baseUrl.configured ? "Secret configured" : "Secret unset"
    : baseUrl.value || "Unset";
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, []);
  return <aside ref={panel} className="dp-utility" aria-label="Utility panel" onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); close(); }
  }}>
    <div className="dp-utility-head">
      <Tabs label="Utility panel views" group={group} value={tab} onChange={select}
        items={[["tests", "Test results"], ["variables", "Variables"]]} />
      <span className="dp-preview-chip">{environment?.name ?? "No environment"}</span>
      <Button variant="quiet" title="Close utility panel" aria-label="Close utility panel" onClick={close}><X size={15} /></Button>
    </div>
    <div className="dp-utility-content" role="tabpanel" id={`${group}-panel-${tab}`} aria-labelledby={`${group}-tab-${tab}`}>
      {tab === "tests" && <p>Review test cases and runs in Tests.
        <Button variant="quiet" onClick={showTests}>Open Tests <ArrowUpRight size={13} /></Button>
      </p>}
      {tab === "variables" && <p><strong>{environment?.name ?? "Environment"}</strong> <code>baseUrl</code> <code>{baseUrlValue}</code></p>}
    </div>
  </aside>;
}
