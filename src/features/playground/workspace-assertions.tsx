/** Purpose: Edits response expectations and renders sanitized assertion outcomes across workspaces. */

import { Plus, Trash2 } from "lucide-react";
import type { AssertionDefinition, AssertionResult, BodyPath, JsonSchema } from "@/engine/types/assertion.types";
import type { JsonValue } from "@/engine/types/request.types";
import { JSON_TYPES } from "./playground-test-config";
import { JsonEditor, parseJson } from "./workspace-code";
import { Button, Dropdown, ExecutionBadge } from "./workspace-controls";

type AssertionType = AssertionDefinition["type"];
export type AssertionDraft = { id: string; type: AssertionType; path: string; value: string };
export const assertionLabels: Record<AssertionType, string> = {
  status: "HTTP status", body: "Response body value", type: "Data type",
  "required-field": "Required field", schema: "JSON Schema", "response-time": "Maximum response time",
};
export const assertionOptions = (Object.keys(assertionLabels) as AssertionType[]).map((value) => ({ value, label: assertionLabels[value] }));
export const assertionDataTypes = [{ value: "", label: "Choose a type" }, ...JSON_TYPES.map((value) => ({ value, label: value }))];
const input = "studio-control mt-1 block w-full font-mono";

export function assertionDrafts(assertions: readonly AssertionDefinition[]): AssertionDraft[] {
  return assertions.map((rule, index) => ({
    id: `imported-${index}`, type: rule.type, path: "path" in rule && rule.path ? JSON.stringify(rule.path) : "",
    value: rule.type === "schema" ? JSON.stringify(rule.schema, null, 2)
      : rule.type === "response-time" ? String(rule.maxMs)
        : rule.type === "body" ? JSON.stringify(rule.expected, null, 2)
          : "expected" in rule ? String(rule.expected) : "",
  }));
}

function json(text: string, label: string): unknown {
  try { return parseJson(text); }
  catch { throw new Error(`${label} must contain valid JSON.`); }
}

function pathOf(text: string, required = false): BodyPath {
  const path = text.trim() ? json(text, "Response field path") : [];
  if (!Array.isArray(path) || path.some((part) => typeof part !== "string" && !(Number.isSafeInteger(part) && part >= 0))) {
    throw new Error("Use a JSON array of field names and nonnegative array indexes.");
  }
  if (required && !path.length) throw new Error("Enter a nonempty field path.");
  return path;
}

export function buildResponseAssertions(drafts: readonly AssertionDraft[]): AssertionDefinition[] {
  return drafts.map((draft, index) => {
    const number = Number(draft.value);
    try {
      switch (draft.type) {
        case "status":
          if (!Number.isInteger(number) || number < 100 || number > 599) throw new Error("Enter an expected HTTP status from 100 to 599.");
          return { type: "status", expected: number };
        case "body":
          return { type: "body", path: pathOf(draft.path), expected: json(draft.value, "Expected value") as JsonValue };
        case "type": {
          const expected = JSON_TYPES.find((type) => type === draft.value);
          if (!expected) throw new Error("Choose an expected JSON data type.");
          return { type: "type", path: pathOf(draft.path), expected };
        }
        case "required-field":
          return { type: "required-field", path: pathOf(draft.path, true) };
        case "schema": {
          const schema = json(draft.value, "JSON Schema");
          if (typeof schema !== "boolean" && (!schema || typeof schema !== "object" || Array.isArray(schema))) {
            throw new Error("JSON Schema must be an object or a boolean.");
          }
          return { type: "schema", schema: schema as JsonSchema };
        }
        case "response-time":
          if (!draft.value.trim() || !Number.isFinite(number) || number < 0) throw new Error("Enter a nonnegative response time limit.");
          return { type: "response-time", maxMs: number };
      }
    } catch (error) {
      throw new Error(`Assertion ${index + 1}. ${error instanceof Error ? error.message : "Check this expectation."}`);
    }
  });
}

export function AssertionEditor({ drafts, onChange, limit, disabled, stepStatus = false }: {
  drafts: AssertionDraft[]; onChange: (drafts: AssertionDraft[]) => void; limit: number; disabled?: boolean; stepStatus?: boolean;
}) {
  const choices = stepStatus ? assertionOptions.filter(({ value }) => value !== "status") : assertionOptions;
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    {drafts.length === 0 && <p className="text-secondary">Add an assertion to set an expectation for the response.</p>}
    {drafts.map((draft, index) => {
      const change = (update: Partial<AssertionDraft>) => onChange(drafts.map((row) => row.id === draft.id ? { ...row, ...update } : row));
      const hasPath = draft.type === "body" || draft.type === "type" || draft.type === "required-field";
      return <div key={draft.id} role="group" aria-label={`Assertion ${index + 1}`} className="min-w-0 space-y-2 rounded-md border border-line p-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Dropdown label={`Assertion ${index + 1} type`} value={draft.type} options={choices} disabled={disabled}
            onChange={(type) => change({ type, path: "", value: "" })} className="max-w-full sm:w-52" />
          <Button variant="quiet" title="Remove assertion" aria-label={`Remove assertion ${index + 1}`}
            className="ml-auto" onClick={() => onChange(drafts.filter(({ id }) => id !== draft.id))}><Trash2 size={15} aria-hidden="true" /></Button>
        </div>
        {hasPath && <label className="block">Response field path
          <input className={input} spellCheck={false} value={draft.path} placeholder={'["products", 0, "id"]'} onChange={(event) => change({ path: event.target.value })} />
          <span className="mt-1 block text-xs text-secondary">Use a JSON array of field names and indexes.{draft.type !== "required-field" && " Leave blank for the whole body."}</span>
        </label>}
        {(draft.type === "status" || draft.type === "response-time") && <label className="block max-w-56">
          {draft.type === "status" ? "Expected HTTP status" : "Maximum time (ms)"}
          <input className={input} type="number" value={draft.value} min={draft.type === "status" ? 100 : 0}
            max={draft.type === "status" ? 599 : undefined} step={draft.type === "status" ? 1 : "any"}
            onChange={(event) => change({ value: event.target.value })} />
        </label>}
        {draft.type === "type" && <div className="grid max-w-56 gap-1"><span>Expected response type</span>
          <Dropdown label="Expected response type" value={draft.value} options={assertionDataTypes} disabled={disabled} onChange={(value) => change({ value })} />
        </div>}
        {(draft.type === "schema" || draft.type === "body") &&
          <JsonEditor key={draft.type} label={draft.type === "schema" ? "JSON Schema (draft-07)" : "Expected value (JSON)"}
            compact disabled={disabled} value={draft.value} onChange={(value) => change({ value })} />
        }
      </div>;
    })}
    <Button disabled={drafts.length >= limit} onClick={() => onChange([...drafts, {
      id: crypto.randomUUID(), type: stepStatus ? "body" : "status", path: "", value: "",
    }])}><Plus size={14} aria-hidden="true" />Add assertion</Button>
  </fieldset>;
}

export function AssertionResults({ results }: { results: readonly AssertionResult[] }) {
  return <ul className="divide-y divide-line rounded-md border border-line" aria-label="Assertion results">
    {results.map((result, index) => <li key={index} className="space-y-1 p-2.5">
      <div className="flex flex-wrap items-center gap-2"><ExecutionBadge status={result.passed ? "PASS" : "FAIL"} />
        <strong className="text-xs">{assertionLabels[result.type]}</strong>
      </div>
      <p className="wrap-anywhere text-secondary">{result.message}</p>
      <p className="wrap-anywhere font-mono text-xs">Expected {JSON.stringify(result.expected)} · Actual {JSON.stringify(result.actual) ?? "missing"}</p>
      {Boolean(result.errors?.length) && <ul className="list-disc pl-4 wrap-anywhere text-xs text-negative">
        {result.errors?.map((error, i) => <li key={i}>{error}</li>)}
      </ul>}
    </li>)}
  </ul>;
}
