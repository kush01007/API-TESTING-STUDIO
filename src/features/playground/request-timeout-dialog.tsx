/** Purpose: Edits the current request timeout without taking space in the request toolbar. */

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "./workspace-controls";
import { MAX_TIMEOUT_MS } from "./playground-config";

export function RequestTimeoutDialog({ timeout, onSave, onClose }: { timeout: string; onSave: (value: string) => void; onClose: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [value, setValue] = useState(timeout);
  const valid = Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= MAX_TIMEOUT_MS;
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid) onSave(value);
  }
  return createPortal(<dialog ref={modal} className="studio-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <form onSubmit={submit} className="space-y-3">
      <h2 id={title} className="studio-section-title">Request timeout</h2>
      <label className="block">Timeout (ms)
        <input autoFocus required type="number" min={1} max={MAX_TIMEOUT_MS} step={1} className="studio-control mt-1 block w-full font-mono"
          value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <p className="text-xs text-secondary">Enter a whole number from 1 to {MAX_TIMEOUT_MS.toLocaleString()} ms.</p>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!valid}>Apply timeout</Button>
      </div>
    </form>
  </dialog>, document.body);
}
