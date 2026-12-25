/** Purpose: Edits the current request timeout without taking space in the request toolbar. */

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "./workspace-controls";
import { MAX_TIMEOUT_MS } from "./playground-config";

export function RequestTimeoutDialog({ timeout, maxRedirects = 0, redirectLimit = 0, onSave, onClose }: {
  timeout: string; maxRedirects?: number; redirectLimit?: number; onSave: (value: string, redirects?: number) => void; onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [value, setValue] = useState(timeout);
  const [follow, setFollow] = useState(maxRedirects > 0);
  const [hops, setHops] = useState(String(Math.min(maxRedirects || redirectLimit, redirectLimit)));
  const redirectValid = !redirectLimit || !follow || Number.isInteger(Number(hops)) && Number(hops) >= 1 && Number(hops) <= redirectLimit;
  const valid = redirectValid && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= MAX_TIMEOUT_MS;
  useEffect(() => {
    const dialog = modal.current;
    const origin = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid) onSave(value, redirectLimit && (follow || maxRedirects > 0) ? follow ? Number(hops) : 0 : undefined);
  }
  return createPortal(<dialog ref={modal} className="studio-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <form onSubmit={submit} className="space-y-3">
      <h2 id={title} className="studio-section-title">{redirectLimit ? "Request settings" : "Request timeout"}</h2>
      <label className="block">Timeout (ms)
        <input autoFocus required type="number" min={1} max={MAX_TIMEOUT_MS} step={1} className="studio-control mt-1 block w-full font-mono"
          value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <p className="text-xs text-secondary">Enter a whole number from 1 to {MAX_TIMEOUT_MS.toLocaleString()} ms.</p>
      {redirectLimit > 0 && <fieldset className="space-y-2 border-t border-line pt-2">
        <legend className="sr-only">Redirects</legend>
        <label className="flex items-center gap-2"><input className="studio-check" type="checkbox" checked={follow}
          onChange={(event) => setFollow(event.target.checked)} />Follow redirects</label>
        <label className="flex items-center justify-between gap-2">Maximum redirects
          <input className="studio-control w-20 font-mono" type="number" min={1} max={redirectLimit} step={1}
            required={follow} disabled={!follow} value={hops} onChange={(event) => setHops(event.target.value)} />
        </label>
        <p className="text-xs text-secondary">These settings apply to external APIs. Server limits and destination checks apply to every hop.</p>
      </fieldset>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!valid}>{redirectLimit ? "Apply settings" : "Apply timeout"}</Button>
      </div>
    </form>
  </dialog>, document.body);
}
