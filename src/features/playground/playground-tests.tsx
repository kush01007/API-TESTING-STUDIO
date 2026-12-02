/**
 * Purpose: Configures, previews, and runs generated tests for the current playground request.
 */

"use client";

import { useState } from "react";
import type { JsonDataType } from "@/engine/types/assertion.types";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { SuiteResult, TestResult } from "@/engine/types/result.types";
import type { TestCase } from "@/engine/types/test.types";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_TESTS, type FieldSettings, type PlaygroundTestConfig } from "./playground-test-config";

type FieldDraft = Omit<FieldSettings, "field" | "invalidStatus" | "min" | "max"> & {
  invalidStatus: string;
  min: string;
  max: string;
};

const emptyDraft: FieldDraft = { invalidStatus: "400", min: "", max: "" };
const inputClass = "rounded border border-[#c9d3df] bg-white px-2 py-1.5 text-sm text-[#16202b] focus-visible:outline-2 focus-visible:outline-[#2059b6]";
const buttonClass = "rounded border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const actionClass = `${buttonClass} border-[#c9d3df] text-[#2059b6] hover:bg-[#edf3fd]`;
const codeClass = "mt-1 max-h-56 overflow-auto rounded border border-[#dce3eb] bg-[#f9fbfd] p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap";
const statusClass = { PASS: "bg-[#e9f5ed] text-[#205c39]", FAIL: "bg-[#fff0ed] text-[#98321d]", ERROR: "bg-[#fff0ed] text-[#98321d]" };

function defaultDraft(field: string, registrationDefaults: boolean): FieldDraft {
  if (registrationDefaults && field === "email") return { ...emptyDraft, required: true, expectedType: "string", email: true };
  if (registrationDefaults && field === "password") return { ...emptyDraft, required: true, nonEmpty: true, expectedType: "string" };
  return emptyDraft;
}

function detectFields(text: string): [string, JsonValue][] {
  try {
    const body: unknown = JSON.parse(text);
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? Object.entries(body as Record<string, JsonValue>)
      : [];
  } catch {
    return [];
  }
}

async function postTests<T>(action: "generate" | "run", body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/playground/tests/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the playground. Check that Next.js is running.");
  }
  const data: { message?: string } = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message ?? "The playground could not complete this operation.");
  return data as T;
}

function formatBody(body: JsonValue | undefined): string {
  return body === undefined || body === "" ? "Empty body" : typeof body === "string" ? body : JSON.stringify(body, null, 2);
}

export function PlaygroundTests({ buildRequest, bodyText, requestKey, registrationDefaults }: {
  buildRequest: () => HttpRequest;
  bodyText: string;
  requestKey: string;
  registrationDefaults: boolean;
}) {
  const [successStatus, setSuccessStatus] = useState("201");
  const [drafts, setDrafts] = useState(new Map<string, FieldDraft>());
  const [generation, setGeneration] = useState<{ key: string; config: PlaygroundTestConfig; tests: TestCase[] } | null>(null);
  const [lastRun, setLastRun] = useState<SuiteResult | null>(null);
  const [pending, setPending] = useState<{ action: "generate" | "run"; testId?: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);

  const fields = detectFields(bodyText).map(([field, value]) => {
    const type = jsonType(value);
    return { field, type, draft: drafts.get(field) ?? defaultDraft(field, registrationDefaults) };
  });
  const fieldSettings: FieldSettings[] = fields.flatMap(({ field, type, draft }) => {
    const supportsEmpty = type === "string" || type === "array" || type === "object";
    const supportsBounds = type === "number" || type === "string" || type === "array";
    const nonEmpty = supportsEmpty && draft.nonEmpty;
    const email = type === "string" && draft.email;
    const min = supportsBounds && draft.min !== "" ? Number(draft.min) : undefined;
    const max = supportsBounds && draft.max !== "" ? Number(draft.max) : undefined;
    if (!draft.required && !nonEmpty && !draft.expectedType && !email && min === undefined && max === undefined) return [];
    return [{ field, invalidStatus: Number(draft.invalidStatus), required: draft.required, nonEmpty, expectedType: draft.expectedType, email, min, max }];
  });
  const key = JSON.stringify([requestKey, successStatus, fieldSettings]);
  const currentTests = generation?.key === key ? generation : null;
  const resultById = new Map(lastRun?.results.map((result) => [result.testId, result]));

  function editField(field: string, draft: FieldDraft, change: Partial<FieldDraft>) {
    setDrafts((values) => new Map(values).set(field, { ...draft, ...change }));
  }

  async function generate() {
    if (pending) return;
    setPending({ action: "generate" });
    setError(null);
    try {
      const config = { request: buildRequest(), successStatus: Number(successStatus), fields: fieldSettings };
      const { tests } = await postTests<{ tests: TestCase[] }>("generate", config);
      setGeneration({ key, config, tests });
      setLastRun(null);
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not generate tests." });
    } finally {
      setPending(null);
    }
  }

  async function run(testId?: string) {
    if (!currentTests || pending) return;
    setPending({ action: "run", testId });
    setError(null);
    setLastRun(null);
    try {
      if (testId === undefined) {
        setLastRun(await postTests<SuiteResult>("run", { config: currentTests.config }));
      } else {
        const { result } = await postTests<{ result: TestResult }>("run", { config: currentTests.config, testId });
        setLastRun({ results: [result], summary: {
          total: 1, passed: Number(result.status === "PASS"), failed: Number(result.status === "FAIL"),
          errors: Number(result.status === "ERROR"), durationMs: result.durationMs,
        } });
      }
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not run the tests." });
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="mx-auto mt-4 max-w-[1260px] rounded-lg border border-[#dce3eb] bg-white p-4 text-[#16202b]" aria-labelledby="testing-heading">
      <h2 id="testing-heading" className="text-base font-semibold">Automatic tests</h2>
      <p className="mt-1 text-sm text-[#526275]">Use the request above as a valid example. Select field rules to generate up to {MAX_PLAYGROUND_TESTS} tests.</p>

      <fieldset className="mt-4 space-y-4" disabled={pending !== null}>
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          Expected successful HTTP status
          <input className={`${inputClass} w-24`} type="number" min="100" max="599" value={successStatus} onChange={(event) => setSuccessStatus(event.target.value)} />
        </label>

        {fields.length === 0 && <p className="text-sm text-[#526275]">Enter a JSON object in the request body to configure field rules.</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {fields.map(({ field, type, draft }) => (
            <fieldset key={field} className="min-w-0 rounded border border-[#dce3eb] p-3">
              <legend className="max-w-full px-1 font-mono text-sm font-semibold break-all">{field || '""'}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#2059b6]" checked={draft.required ?? false} onChange={(event) => editField(field, draft, { required: event.target.checked })} />Required field</label>
                {(type === "string" || type === "array" || type === "object") && (
                  <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#2059b6]" checked={draft.nonEmpty ?? false} onChange={(event) => editField(field, draft, { nonEmpty: event.target.checked })} />Non-empty value</label>
                )}
                {type === "string" && <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#2059b6]" checked={draft.email ?? false} onChange={(event) => editField(field, draft, { email: event.target.checked })} />Email format</label>}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-medium">
                <label className="grid gap-1">Expected data type
                  <select className={`${inputClass} min-w-0`} value={draft.expectedType ?? ""} onChange={(event) => editField(field, draft, { expectedType: (event.target.value || undefined) as JsonDataType | undefined })}>
                    <option value="">Any</option>
                    {JSON_TYPES.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>
                <label className="grid gap-1">Expected invalid status
                  <input className={`${inputClass} min-w-0`} type="number" min="100" max="599" value={draft.invalidStatus} onChange={(event) => editField(field, draft, { invalidStatus: event.target.value })} />
                </label>
                {(type === "number" || type === "string" || type === "array") && (["min", "max"] as const).map((bound) => (
                  <label key={bound} className="grid gap-1">{bound === "min" ? "Minimum" : "Maximum"}{type !== "number" ? " length" : ""}
                    <input className={`${inputClass} min-w-0`} type="number" step={type === "number" ? "any" : 1} min={type === "number" ? undefined : 0} max={type === "number" ? undefined : MAX_BOUNDARY_LENGTH} placeholder="Optional" value={draft[bound]} onChange={(event) => editField(field, draft, { [bound]: event.target.value })} />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className={`${buttonClass} border-transparent bg-[#2059b6] text-white hover:bg-[#18488f]`} disabled={pending !== null} onClick={generate}>{pending?.action === "generate" ? "Generating…" : "Generate Tests"}</button>
        <button type="button" className={actionClass} disabled={!currentTests || pending !== null} onClick={() => run()}>{pending?.action === "run" && pending.testId === undefined ? "Running suite…" : "Run All Tests"}</button>
        {generation && !currentTests && <span className="text-sm text-[#526275]">Request or rules changed. Generate tests again to run them.</span>}
      </div>
      {error?.key === key && <p role="alert" className="mt-3 rounded border border-[#f0c9bf] bg-[#fff5f2] p-3 text-sm text-[#8e2d20]">{error.message}</p>}

      {currentTests && (
        <div className="mt-5 space-y-3">
          <h3 className="text-sm font-semibold">Generated tests ({currentTests.tests.length})</h3>
          {lastRun && (
            <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 rounded border border-[#dce3eb] bg-[#f6f8fb] p-3 text-sm">
              <strong>Latest run</strong>
              <span>Total {lastRun.summary.total}</span><span>Passed {lastRun.summary.passed}</span>
              <span>Failed {lastRun.summary.failed}</span><span>Errors {lastRun.summary.errors}</span>
              <span>Duration {lastRun.summary.durationMs.toFixed(1)} ms</span>
            </p>
          )}
          <ul className="divide-y divide-[#dce3eb] rounded border border-[#dce3eb]">
            {currentTests.tests.map((test) => {
              const result = resultById.get(test.id);
              const expected = test.assertions.find((assertion) => assertion.type === "status")?.expected;
              return (
                <li key={test.id} className="p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className={`rounded px-2 py-1 text-xs font-semibold ${result ? statusClass[result.status] : "bg-[#edf1f6] text-[#526275]"}`}>{result?.status ?? "Not run"}</span>
                    <h4 className="min-w-0 flex-1 text-sm font-semibold break-words">{test.name}</h4>
                    <button type="button" className={actionClass} disabled={pending !== null} aria-label={`Run ${test.name}`} onClick={() => run(test.id)}>{pending?.testId === test.id ? "Running…" : "Run test"}</button>
                  </div>
                  <p className="mt-2 font-mono text-xs text-[#526275]">Expected HTTP {expected ?? "—"} · Actual HTTP {result?.response?.statusCode ?? "—"}</p>
                  {result?.status === "ERROR" && <p className="mt-2 text-sm text-[#8e2d20]">{result.error.messages.join(" ")}</p>}
                  {result?.assertionResults.filter((assertion) => !assertion.passed).map((assertion, index) => (
                    <p key={index} className="mt-2 text-sm text-[#8e2d20]">{assertion.message}</p>
                  ))}
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-[#2059b6]">Inspect request{result?.response && " and response"}</summary>
                    <div className="mt-2 grid gap-3 md:grid-cols-2">
                      <div className="min-w-0"><h5 className="text-xs font-semibold">Generated request body</h5><pre className={codeClass}>{test.request.body === undefined ? "Empty body" : JSON.stringify(test.request.body, null, 2)}</pre></div>
                      {result?.response && <div className="min-w-0"><h5 className="text-xs font-semibold">Captured response body</h5><pre className={codeClass}>{formatBody(result.response.body)}</pre></div>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
