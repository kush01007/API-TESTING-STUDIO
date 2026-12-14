/** Purpose: Presents the approved authentication panel using the request's masked credential draft. */

import type { AuthDraft } from "@/features/playground/playground-auth";
import { Dropdown, SecretInput } from "@/features/playground/workspace-controls";

const schemes = [
  { value: "none", label: "No authentication" }, { value: "bearer", label: "Bearer token" },
  { value: "basic", label: "Basic authentication" }, { value: "api-key", label: "API key" },
] as const;
const locations = [{ value: "header", label: "Header" }, { value: "query", label: "Query parameter" }] as const;

export function RequestAuthPanel({ draft, onChange, disabled }: {
  draft: AuthDraft; onChange: (draft: AuthDraft) => void; disabled: boolean;
}) {
  const update = (patch: Partial<AuthDraft>) => onChange({ ...draft, ...patch });
  return <div className="dp-config-form">
    <label className="dp-field">Authentication type
      <Dropdown label="Authentication type" value={draft.type} options={schemes} disabled={disabled}
        onChange={(type) => onChange({ type, location: "header", name: "", username: "", value: "" })} />
    </label>
    {draft.type === "api-key" && <>
      <label className="dp-field">Key name
        <input className="studio-control" autoComplete="off" spellCheck={false} value={draft.name} disabled={disabled}
          onChange={(event) => update({ name: event.target.value })} />
      </label>
      <label className="dp-field">Send in
        <Dropdown label="Send in" value={draft.location} options={locations} disabled={disabled} onChange={(location) => update({ location })} />
      </label>
    </>}
    {draft.type === "basic" && <SecretInput label="Username" value={draft.username} disabled={disabled} autoComplete="off"
      onChange={(event) => update({ username: event.target.value })} />}
    {draft.type !== "none" && <SecretInput label={draft.type === "basic" ? "Password" : draft.type === "bearer" ? "Bearer token" : "Key value"}
      value={draft.value} disabled={disabled} autoComplete="off" onChange={(event) => update({ value: event.target.value })} />}
    <p>Authentication values stay masked while you edit them. Saved credentials are omitted unless you use an environment secret reference.</p>
  </div>;
}
