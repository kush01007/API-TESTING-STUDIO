/** Purpose: Shows editable source facts and the exact native cases proposed for a reviewed endpoint. */

import { useState } from "react";
import { Button, Notice } from "@/features/playground/workspace-controls";
import { pathParameters } from "@/features/workspace/path-template";
import { nativeDraft, suggestedCases, type Review } from "@/features/workspace/source-review";
import { Dialog } from "./controls";
import { RequestJsonEditor } from "./request-code-editor";

export function SourceReview({ value, base, change, close, duplicate }: {
  value: Review; base: string; change: (review: Review) => void; close: () => void; duplicate: (review: Review) => boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  const [cases, setCases] = useState<ReturnType<typeof suggestedCases> | undefined>(() => value.tests ? suggestedCases(value, base) : undefined);
  const { endpoint } = draft;
  function update(patch: Partial<Review>) {
    setDraft({ ...draft, ...patch, tests: false, copy: false });
    setCases(undefined);
    setError("");
  }
  function validate(generate: boolean) {
    try {
      nativeDraft(draft, base);
      if (generate) setCases(suggestedCases(draft, base));
      else { change({ ...draft, tests: Boolean(cases) }); close(); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the request settings."); }
  }
  function input(label: string, property: "name" | "path" | "query" | "status" | "invalid" | "missing" | "bearer", placeholder = "") {
    return <label className="dp-field">{label}<input className="studio-control" value={draft[property]} placeholder={placeholder}
      onChange={(event) => update({ [property]: event.target.value })} /></label>;
  }
  return <Dialog title={endpoint.method + " " + endpoint.path} close={close} restoreFocus className="dp-suite-editor">
    <div className="dp-source-review">
      <section className="dp-source-fields">
        <h3>Source evidence</h3>
        <p>{endpoint.framework} · {endpoint.evidence.join(" · ")}</p>
        {endpoint.handler && <p>Handler {endpoint.handler}</p>}
        {endpoint.middleware.length > 0 && <p>Middleware {endpoint.middleware.join(", ")}</p>}
        {endpoint.auth && <p>Authentication or authorization indicated. Confirm the scheme.</p>}
        <p>Observed statuses {endpoint.statuses.join(", ") || "Unknown"}</p>
        {endpoint.unresolved.length > 0 && <p>Unresolved · {endpoint.unresolved.join(", ")}</p>}
        {(["fields", "response"] as const).map((key) => endpoint[key].length > 0 && <div key={key}>
          <h3>{key === "fields" ? "Request fields" : "Response fields"}</h3>
          {endpoint[key].map((field, index) => <p key={index}><code>{field.name}</code> · {field.type ?? "Unknown type"}{field.required && " · required"}
            {field.min !== undefined && " · min " + field.min}{field.max !== undefined && " · max " + field.max}{field.email && " · email"}</p>)}
        </div>)}
        <p>Sample values are suggestions. Verify them against the contract.</p>
      </section>
      <section className="dp-source-fields">
        {input("Request name", "name")}{input("Endpoint path", "path")}
        {pathParameters(draft.path).map((key) => <label className="dp-field" key={key}>Path · {key}
          <input className="studio-control" value={draft.params[key] ?? ""} onChange={(event) => update({ params: { ...draft.params, [key]: event.target.value } })} /></label>)}
        {input("Query names (comma separated)", "query")}
        {[...new Set(draft.query.split(",").map((key) => key.trim()).filter(Boolean))].slice(0, 24).map((key) => <label className="dp-field" key={key}>Query · {key}
          <input className="studio-control" value={draft.queryValues[key] ?? ""} onChange={(event) => update({ queryValues: { ...draft.queryValues, [key]: event.target.value } })} /></label>)}
        {input("Bearer reference (optional)", "bearer", "{{accessToken}}")}
        {!["GET", "HEAD"].includes(endpoint.method) && <RequestJsonEditor className="max-h-48 overflow-auto" label="Request body" value={draft.body} onChange={(body) => update({ body })} />}
        <div className="dp-config-grid">{input("Expected status", "status")}{input("Invalid input status", "invalid")}{input("Missing credentials status", "missing")}</div>
        <Button onClick={() => validate(true)}>Generate Tests</Button>
        {cases && <div className="dp-source-list">{cases.map((test) => <div key={test.id}>
          <strong>{test.name}</strong> · {test.assertions.map((a) => a.type === "status" ? a.expected : a.type).join(", ")}
          <p>{test.name.includes(":") ? "Field rule · " + test.name.split(":").at(-1) : test.id === "auth-missing" ? "Missing authentication" : "Reviewed sample and expected response"}</p>
        </div>)}</div>}
        {cases && <Button onClick={() => setCases(undefined)}>Remove test suggestions</Button>}
        {duplicate(draft) && <label className="dp-check"><input type="checkbox" checked={draft.copy ?? false} onChange={(event) => setDraft({ ...draft, copy: event.target.checked })} />Import a separate copy</label>}
      </section>
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="dp-dialog-actions"><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={() => validate(false)}>{cases ? "Approve request and tests" : "Approve request"}</Button></div>
  </Dialog>;
}
