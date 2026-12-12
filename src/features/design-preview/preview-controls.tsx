/** Purpose: Provides the fixture preview dialogs. */

import { useId, useRef, useState } from "react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { useUnsavedPage } from "./preview-interactions";

import { ActionButton, Dialog } from "@/features/workbench/controls";
export * from "@/features/workbench/controls";

export type Prompt = { title: string; description?: string; initial?: string; fieldLabel?: string; fieldType?: "email"; action: string; danger?: boolean; validate?: (value: string) => string | undefined; run: (value: string) => void };

export function PromptDialog({ prompt, close }: { prompt: Prompt; close: () => void }) {
  const id = useId();
  const [value, setValue] = useState(prompt.initial ?? "");
  const [error, setError] = useState("");
  const submitted = useRef(false);
  useUnsavedPage(prompt.initial !== undefined && value !== prompt.initial);
  return <Dialog title={prompt.title} description={prompt.description} close={close}>
    <form noValidate onSubmit={(event) => {
      event.preventDefault();
      if (submitted.current) return;
      const input = event.currentTarget.elements.namedItem("name") as HTMLInputElement | null;
      const trimmed = value.trim();
      const message = input && (!trimmed ? "Enter a value to continue." : !input.validity.valid ? input.validationMessage : prompt.validate?.(trimmed));
      if (message) {
        setError(message);
        input?.focus();
        return;
      }
      submitted.current = true;
      close();
      prompt.run(trimmed);
    }}>
      {prompt.initial !== undefined && <div className="dp-field"><label htmlFor={`${id}-field`}>{prompt.fieldLabel ?? "Name"}</label>
        <input id={`${id}-field`} className="studio-control" name="name" type={prompt.fieldType ?? "text"} data-initial-focus required maxLength={prompt.fieldType === "email" ? 254 : 70}
          value={value} aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined} onChange={(event) => { setValue(event.target.value); setError(""); }} />
        {error && <span id={id} role="alert" className="text-negative">{error}</span>}</div>}
      <div className="dp-dialog-actions">
        <Button data-initial-focus={prompt.initial === undefined ? "" : undefined} onClick={close}>Cancel</Button>
        <Button type="submit" variant={prompt.danger ? "danger" : "primary"}>{prompt.action}</Button>
      </div>
    </form>
  </Dialog>;
}

type ClosingTab = { id: string; title: string; name?: string; requestEdited: boolean; testsEdited: boolean };

export function CloseTabsDialog({ tabs, close, discard, save }: {
  tabs: ClosingTab[]; close: () => void; discard: () => void; save: (names: ReadonlyMap<string, string>) => void;
}) {
  const [invalid, setInvalid] = useState("");
  const requests = tabs.filter(({ requestEdited }) => requestEdited);
  const testDrafts = tabs.some(({ testsEdited }) => testsEdited);
  const description = tabs.length === 1 ? `“${tabs[0].title}” has unsaved changes.` : `${tabs.length} tabs have unsaved changes.`;
  return <Dialog title="Save changes before closing?" description={description} close={close}>
    <form noValidate onSubmit={(event) => {
      event.preventDefault();
      if (!requests.length) return;
      const values = new FormData(event.currentTarget);
      const names = new Map(requests.map(({ id, title }) => [id, (values.get(id)?.toString() ?? title).trim()]));
      const empty = requests.find(({ id }) => !names.get(id));
      if (empty) {
        setInvalid(empty.id);
        (event.currentTarget.elements.namedItem(empty.id) as HTMLInputElement | null)?.focus();
        return;
      }
      save(names);
    }}>
      {testDrafts && <p className="dp-help-line">Test settings are temporary. Save keeps tabs with edited test settings open.</p>}
      {requests.some(({ name }) => name !== undefined) && <div className="dp-close-names">
        {requests.filter(({ name }) => name !== undefined).map(({ id, name }) => <label className="dp-field" key={id}>
          Request name
          <input className="studio-control" name={id} defaultValue={name} maxLength={70} required
            aria-invalid={invalid === id} aria-describedby={invalid === id ? "dp-close-name-error" : undefined} onChange={() => setInvalid("")} />
          {invalid === id && <span className="dp-field-error" id="dp-close-name-error" role="alert">Enter a request name.</span>}
        </label>)}
      </div>}
      <div className="dp-dialog-actions dp-close-actions">
        <Button data-initial-focus onClick={close}>Cancel</Button>
        <Button variant="danger" onClick={discard}>Discard</Button>
        <ActionButton type="submit" variant="primary" reason={requests.length ? undefined : "This tab has only temporary test settings."}>
          {testDrafts ? "Save request changes" : "Save and close"}
        </ActionButton>
      </div>
    </form>
  </Dialog>;
}

export function MoveRequestDialog({ name, folders, move, close }: {
  name: string; folders: { id: string; name: string }[]; move: (folderId: string) => void; close: () => void;
}) {
  const [target, setTarget] = useState(folders[0]?.id ?? "");
  return <Dialog title="Move request" description={`Choose a different folder for ${name}.`} close={close}>
    <form onSubmit={(event) => { event.preventDefault(); if (target) move(target); }}>
      <div className="dp-field">Destination folder
        <Dropdown label="Destination folder" value={target} options={folders.map(({ id, name }) => ({ value: id, label: name }))} onChange={setTarget} />
      </div>
      <div className="dp-dialog-actions"><Button onClick={close}>Cancel</Button><Button type="submit" variant="primary" disabled={!target}>Move request</Button></div>
    </form>
  </Dialog>;
}

