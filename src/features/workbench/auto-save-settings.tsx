/** Purpose: Provides the workbench's browser-local Auto Save settings. */

import { useState } from "react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { autoSaveOptions, maxAutoSaveDelay, validAutoSave, type AutoSavePreference } from "./auto-save";

export function AutoSaveSettings({ preference, change }: { preference: AutoSavePreference; change: (value: AutoSavePreference) => void }) {
  const [delayInput, setDelayInput] = useState<string>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const afterDelay = preference.mode === "afterDelay";
  return <div className="max-w-md space-y-4">
    <h2 id="editor-settings-heading" className="studio-section-title border-b border-line pb-2">Editor</h2>
    <div className="grid gap-1.5">
      <Dropdown label="Auto Save mode" value={preference.mode} options={autoSaveOptions} onChange={(mode) => {
        change({ mode, delay: preference.delay });
        setSaved(false);
        setError("");
      }} />
      <p className="text-sm text-secondary">Auto Save applies to saved requests. Use Save to name and place a new request.</p>
    </div>
    {afterDelay && <form className="space-y-2" noValidate onSubmit={(event) => {
      event.preventDefault();
      const input = event.currentTarget.elements.namedItem("delay") as HTMLInputElement;
      const value = { mode: preference.mode, delay: input.valueAsNumber };
      if (!validAutoSave(value)) {
        setError(`Enter a whole number from 0 to ${maxAutoSaveDelay.toLocaleString()} ms.`);
        input.focus();
        return;
      }
      change(value);
      setDelayInput(undefined);
      setError("");
      setSaved(true);
    }}>
      <label className="dp-field max-w-48">Auto Save delay (ms)
        <input className="studio-control" type="number" name="delay" min={0} max={maxAutoSaveDelay} step={1}
          value={delayInput ?? preference.delay} aria-invalid={Boolean(error)} aria-describedby={error ? "auto-save-delay-error" : undefined}
          onWheel={(event) => { if (document.activeElement === event.currentTarget) event.currentTarget.blur(); }}
          onChange={(event) => { setDelayInput(event.target.value); setError(""); setSaved(false); }} />
      </label>
      {error && <p id="auto-save-delay-error" className="dp-field-error" role="alert">{error}</p>}
      <div className="flex items-center gap-2">
        <Button type="submit">Apply delay</Button>
        <span className="text-xs text-secondary" role="status">{saved ? "Delay saved." : ""}</span>
      </div>
    </form>}
  </div>;
}
