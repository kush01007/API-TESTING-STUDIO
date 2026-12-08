/**
 * Purpose: Edits in-memory request credentials and optional authentication test scenarios.
 */

import type { AuthTestRules } from "@/engine/generator/testGenerator";
import type { RequestAuth } from "@/engine/types/request.types";
import { Dropdown, SecretInput } from "./workspace-controls";

type CredentialDraft = { username: string; value: string };
export type AuthDraft = CredentialDraft & { type: "none" | RequestAuth["type"]; location: "header" | "query"; name: string };
type Scenario = "invalid" | "expired" | "insufficient";
type ScenarioDraft = CredentialDraft & { status: string };
export type AuthTestsDraft = { missing: string } & Record<Scenario, ScenarioDraft>;

export const emptyAuth: AuthDraft = { type: "none", location: "header", name: "", username: "", value: "" };
const emptyScenario: ScenarioDraft = { username: "", value: "", status: "" };
export const emptyAuthTests: AuthTestsDraft = { missing: "", invalid: emptyScenario, expired: emptyScenario, insufficient: emptyScenario };

const scenarios = [
  ["invalid", "Invalid credentials"], ["expired", "Expired credentials"], ["insufficient", "Lower-privilege credentials"],
] as const;
const input = "studio-control mt-1 block w-full";
const schemes = [
  { value: "none", label: "No Auth" }, { value: "bearer", label: "Bearer Token" },
  { value: "basic", label: "Basic Auth" }, { value: "api-key", label: "API Key" },
] as const;
const keyLocations = [{ value: "header", label: "Header" }, { value: "query", label: "Query parameter" }] as const;

export function requestAuth(draft: AuthDraft): RequestAuth | undefined {
  switch (draft.type) {
    case "bearer": return { type: "bearer", token: draft.value };
    case "basic": return { type: "basic", username: draft.username, password: draft.value };
    case "api-key": return { type: "api-key", location: draft.location, name: draft.name, value: draft.value };
  }
}

export function authTestRules(auth: RequestAuth | undefined, draft: AuthTestsDraft): AuthTestRules | undefined {
  if (!auth) return undefined;
  const rules: AuthTestRules = {};
  if (draft.missing !== "") rules.missingStatus = Number(draft.missing);
  for (const [scenario] of scenarios) {
    const alternate = draft[scenario];
    if (alternate.status === "" && !alternate.value && !alternate.username) continue;
    const credentials = auth.type === "basic" ? { ...auth, username: alternate.username, password: alternate.value }
      : auth.type === "bearer" ? { ...auth, token: alternate.value } : { ...auth, value: alternate.value };
    rules[scenario] = { credentials, expectedStatus: Number(alternate.status) };
  }
  return Object.keys(rules).length > 0 ? rules : undefined;
}

function CredentialInputs({ type, draft, change }: {
  type: RequestAuth["type"]; draft: CredentialDraft; change: (update: Partial<CredentialDraft>) => void;
}) {
  return (
    <>
      {type === "basic" && <SecretInput label="Username" value={draft.username} onChange={(event) => change({ username: event.target.value })} />}
      <SecretInput label={type === "basic" ? "Password" : type === "bearer" ? "Token" : "Key value"}
        value={draft.value} onChange={(event) => change({ value: event.target.value })} />
    </>
  );
}

export function RequestAuthEditor({ draft, onChange }: { draft: AuthDraft; onChange: (draft: AuthDraft) => void }) {
  const change = (update: Partial<AuthDraft>) => onChange({ ...draft, ...update });
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid max-w-xs gap-1"><span>Auth type</span>
        <Dropdown label="Auth type" value={draft.type} options={schemes} onChange={(type) => onChange({ ...emptyAuth, type })} />
      </div>
      {draft.type === "api-key" && <div className="grid gap-2 sm:grid-cols-2">
        <label>Name <input className={input} value={draft.name} onChange={(event) => change({ name: event.target.value })} /></label>
        <div className="grid min-w-0 gap-1"><span>Send in</span>
          <Dropdown label="Send in" value={draft.location} options={keyLocations} onChange={(location) => change({ location })} />
        </div>
      </div>}
      {draft.type !== "none" && <div className="grid gap-2 sm:grid-cols-2"><CredentialInputs type={draft.type} draft={draft} change={change} /></div>}
    </div>
  );
}

export function AuthTestsEditor({ auth, draft, onChange }: {
  auth: RequestAuth; draft: AuthTestsDraft; onChange: (draft: AuthTestsDraft) => void;
}) {
  return (
    <details className="min-w-0 rounded-md border border-line px-3 py-2">
      <summary className="cursor-pointer font-semibold">Authentication scenarios</summary>
      <div className="mt-2">
      <p className="mb-2 text-secondary">Valid credentials come from the Auth section. Enter an expected status and supply alternate credentials for the scenarios you want to test. Credentials are hidden in previews and results.</p>
      <label className="block max-w-52">Missing credentials status
        <input type="number" min="100" max="599" placeholder="Optional" className={input} value={draft.missing} onChange={(event) => onChange({ ...draft, missing: event.target.value })} />
      </label>
      {scenarios.map(([key, name]) => (
        <fieldset key={key} className="mt-3 rounded border border-line p-2">
          <legend className="px-1 font-medium">{name}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <label>Expected status
              <input type="number" min="100" max="599" placeholder="Optional" className={input} value={draft[key].status} onChange={(event) => onChange({ ...draft, [key]: { ...draft[key], status: event.target.value } })} />
            </label>
            <CredentialInputs type={auth.type} draft={draft[key]} change={(update) => onChange({ ...draft, [key]: { ...draft[key], ...update } })} />
          </div>
        </fieldset>
      ))}
      </div>
    </details>
  );
}
