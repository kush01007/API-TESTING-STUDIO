/**
 * Purpose: Configures, previews, and runs generated tests for the current playground request.
 */

"use client";

import { playgroundHeaders } from "./playground-request-client";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { useId, useRef, useState } from "react";
import { FlaskConical, Play } from "lucide-react";
import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import type { SuiteResult, TestResult } from "@/engine/types/result.types";
import type { TestCase } from "@/engine/types/test.types";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_ASSERTIONS, MAX_PLAYGROUND_TESTS, type FieldSettings, type PlaygroundTestConfig } from "./playground-test-config";
import { AuthTestsEditor, authTestRules, emptyAuthTests, type AuthTestsDraft } from "./playground-auth";
import { CodeViewer } from "./workspace-code";
import { Button, Dropdown, EmptyState, ExecutionBadge, ResultDetails, StatusBadge } from "./workspace-controls";
import { AssertionEditor, AssertionResults, buildResponseAssertions, type AssertionDraft } from "./workspace-assertions";

type TestPreview = Omit<TestCase, "assertions"> & {
  assertions: ({ type: "status"; expected: number } | { type: Exclude<TestCase["assertions"][number]["type"], "status"> })[];
};

type FieldDraft = Omit<FieldSettings, "field" | "invalidStatus" | "min" | "max"> & {
  invalidStatus: string;
  min: string;
  max: string;
};

const emptyDraft: FieldDraft = { invalidStatus: "400", min: "", max: "" };
const inputClass = "studio-control w-full font-mono";
const typeChoices = [{ value: "" as const, label: "Any" }, ...JSON_TYPES.map((value) => ({ value, label: value }))];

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

async function postTests<T>(action: "generate" | "run" | "assert", body: unknown, workspaceId?: string, environment?: EnvironmentScope, onAccessError?: (status: number) => void): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/playground/tests/${action}`, {
      method: "POST",
      headers: playgroundHeaders(workspaceId, environment),
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the playground. Check that Next.js is running.");
  }
  const data: { message?: string } = await response.json().catch(() => ({}));
  if (response.status === 401 || response.status === 403) onAccessError?.(response.status);
  if (!response.ok) throw new Error(data.message ?? "The playground could not complete this operation.");
  return data as T;
}

function formatBody(body: JsonValue | undefined): string {
  return body === undefined || body === "" ? "Empty body" : typeof body === "string" ? body : JSON.stringify(body, null, 2);
}

export function PlaygroundTests({ buildRequest, bodyText, requestKey, registrationDefaults, imported, auth, workspaceId, readOnly = false, environment, environmentReady = true, onAccessError }: {
  buildRequest: () => HttpRequest;
  bodyText: string;
  requestKey: string;
  registrationDefaults: boolean;
  imported?: ImportedOperation;
  auth?: RequestAuth;
  workspaceId?: string;
  readOnly?: boolean;
  environment?: EnvironmentScope;
  environmentReady?: boolean;
  onAccessError?: (status: number) => void;
}) {
  const id = useId();
  const inFlight = useRef(false);
  const generatedHeading = useRef<HTMLHeadingElement>(null);
  const [successStatusDraft, setSuccessStatus] = useState(imported ? String(imported.successStatus ?? "") : undefined);
  const [drafts, setDrafts] = useState(() => new Map<string, FieldDraft>(imported?.fields.map(({ field, min, max, ...rule }) => [field, {
    ...rule, min: String(min ?? ""), max: String(max ?? ""), invalidStatus: String(imported.invalidStatus ?? ""),
  }])));
  const [generation, setGeneration] = useState<{ key: string; config: PlaygroundTestConfig; tests: TestPreview[] } | null>(null);
  const [lastRun, setLastRun] = useState<SuiteResult | null>(null);
  const [pending, setPending] = useState<{ action: "generate" | "run" | "assert"; testId?: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [authScenarios, setAuthScenarios] = useState<{ key: string; draft: AuthTestsDraft } | null>(null);
  const [responseDrafts, setResponseDrafts] = useState<AssertionDraft[]>([]);
  const [applyToSample, setApplyToSample] = useState(false);
  const [responseRun, setResponseRun] = useState<{ key: string; result?: TestResult; error?: string } | null>(null);
  const successStatus = successStatusDraft ?? (auth ? "" : "201");
  const authKey = auth?.type === "api-key" ? JSON.stringify([auth.type, auth.location, auth.name]) : auth?.type ?? "none";
  const authDraft = authScenarios?.key === authKey ? authScenarios.draft : emptyAuthTests;
  const authRules = authTestRules(auth, authDraft);

  const fields = detectFields(bodyText).map(([field, value]) => {
    const type = jsonType(value);
    return { field, type, draft: drafts.get(field) ?? (imported ? { ...emptyDraft, invalidStatus: "" } : defaultDraft(field, registrationDefaults)) };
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
  const assertionKey = JSON.stringify([requestKey, responseDrafts]);
  const staleResponseRun = responseRun && responseRun.key !== assertionKey;
  const key = JSON.stringify([requestKey, successStatus, fieldSettings, authRules, applyToSample ? responseDrafts : null]);
  const currentTests = generation?.key === key ? generation : null;
  const statusesMissing = ((imported || auth) && !successStatus) || (imported && fieldSettings.some((rule) => rule.invalidStatus === 0));
  const resultById = new Map(lastRun?.results.map((result) => [result.testId, result]));

  function editField(field: string, draft: FieldDraft, change: Partial<FieldDraft>) {
    setDrafts((values) => new Map(values).set(field, { ...draft, ...change }));
  }

  async function generate() {
    if (inFlight.current || !environmentReady) return;
    inFlight.current = true;
    setPending({ action: "generate" });
    setError(null);
    try {
      const config = { request: buildRequest(), successStatus: Number(successStatus), fields: fieldSettings, authRules,
        sampleAssertions: applyToSample ? buildResponseAssertions(responseDrafts) : undefined };
      const { tests } = await postTests<{ tests: TestPreview[] }>("generate", config, workspaceId, environment, onAccessError);
      setGeneration({ key, config, tests });
      requestAnimationFrame(() => {
        const heading = generatedHeading.current;
        if (heading?.getClientRects().length) heading.focus();
      });
      setLastRun(null);
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not generate tests." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function run(testId?: string) {
    if (!currentTests || inFlight.current || readOnly || !environmentReady) return;
    inFlight.current = true;
    setPending({ action: "run", testId });
    setError(null);
    setLastRun(null);
    try {
      if (testId === undefined) {
        setLastRun(await postTests<SuiteResult>("run", { config: currentTests.config }, workspaceId, environment, onAccessError));
      } else {
        const { result } = await postTests<{ result: TestResult }>("run", { config: currentTests.config, testId }, workspaceId, environment, onAccessError);
        setLastRun({ results: [result], summary: {
          total: 1, passed: Number(result.status === "PASS"), failed: Number(result.status === "FAIL"),
          errors: Number(result.status === "ERROR"), durationMs: result.durationMs,
        } });
      }
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not run the tests." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function runResponse() {
    if (inFlight.current || !responseDrafts.length || readOnly || !environmentReady) return;
    inFlight.current = true;
    setPending({ action: "assert" });
    setResponseRun(null);
    try {
      const { result } = await postTests<{ result: TestResult }>("assert", {
        request: buildRequest(), assertions: buildResponseAssertions(responseDrafts),
      }, workspaceId, environment, onAccessError);
      setResponseRun({ key: assertionKey, result });
    } catch (problem) {
      setResponseRun({ key: assertionKey, error: problem instanceof Error ? problem.message : "Could not test the response." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  return <div className="space-y-3">
    <section className="min-w-0 rounded-lg border border-line bg-panel p-3 sm:p-4" aria-labelledby={`${id}-rules`}>
    <h2 id={`${id}-rules`} className="studio-section-title">Request Validation Rules</h2>
    <p className="mt-1 text-secondary">Generate up to {MAX_PLAYGROUND_TESTS} cases from the current request and the rules below.</p>
    {statusesMissing && <p className="mt-1 text-warning">Enter the missing expected statuses before generating tests.</p>}

    <fieldset className="mt-3 min-w-0 space-y-3" disabled={pending !== null}>
      <label className="flex flex-wrap items-center gap-2 font-medium">Expected success status
        <input className="studio-control w-20 font-mono" type="number" min="100" max="599" value={successStatus} onChange={(event) => setSuccessStatus(event.target.value)} />
      </label>
      {auth && <AuthTestsEditor auth={auth} draft={authDraft} onChange={(draft) => setAuthScenarios({ key: authKey, draft })} />}

      {fields.length === 0 && <p className="text-secondary">Enter a JSON object in the request body to configure field rules.</p>}
      {fields.length > 0 && <div className="min-w-0 divide-y divide-line rounded-md border border-line">
        {fields.map(({ field, type, draft }) => <div key={field} role="group" aria-label={`Rules for ${field}`}
          className="grid min-w-0 items-start gap-3 p-2.5 xl:grid-cols-[minmax(11rem,1fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <p className="mb-2 font-mono font-semibold wrap-anywhere">{field || '""'} <span className="text-xs font-normal text-muted">{type}</span></p>
            <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-secondary">
              <label className="flex items-center gap-1.5"><input type="checkbox" className="studio-check" checked={draft.required ?? false} onChange={(event) => editField(field, draft, { required: event.target.checked })} />Required</label>
              {(type === "string" || type === "array" || type === "object") && <label className="flex items-center gap-1.5"><input type="checkbox" className="studio-check" checked={draft.nonEmpty ?? false} onChange={(event) => editField(field, draft, { nonEmpty: event.target.checked })} />Non-empty</label>}
              {type === "string" && <label className="flex items-center gap-1.5"><input type="checkbox" className="studio-check" checked={draft.email ?? false} onChange={(event) => editField(field, draft, { email: event.target.checked })} />Email format</label>}
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2 text-xs font-medium lg:grid-cols-4">
            <div className="grid min-w-0 gap-1"><span>Expected data type</span>
              <Dropdown label={`Expected data type for ${field}`} options={typeChoices} value={draft.expectedType ?? ""}
                disabled={pending !== null} onChange={(value) => editField(field, draft, { expectedType: value || undefined })} />
            </div>
            <label className="grid min-w-0 gap-1">Invalid status
              <input className={inputClass} type="number" min="100" max="599" value={draft.invalidStatus} onChange={(event) => editField(field, draft, { invalidStatus: event.target.value })} />
            </label>
            {(type === "number" || type === "string" || type === "array") && (["min", "max"] as const).map((bound) => <label key={bound} className="grid min-w-0 gap-1">{bound === "min" ? "Minimum" : "Maximum"}{type !== "number" ? " length" : ""}
              <input className={inputClass} type="number" step={type === "number" ? "any" : 1} min={type === "number" ? undefined : 0} max={type === "number" ? undefined : MAX_BOUNDARY_LENGTH} placeholder="Optional" value={draft[bound]} onChange={(event) => editField(field, draft, { [bound]: event.target.value })} />
            </label>)}
          </div>
        </div>)}
      </div>}
    </fieldset>

    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button variant="primary" disabled={pending !== null || statusesMissing || !environmentReady} onClick={generate}><FlaskConical size={15} aria-hidden="true" />{pending?.action === "generate" ? "Generating…" : "Generate Tests"}</Button>
      <Button disabled={!currentTests || pending !== null || readOnly || !environmentReady} onClick={() => run()}><Play size={14} aria-hidden="true" />{pending?.action === "run" && pending.testId === undefined ? "Running suite…" : "Run All Tests"}</Button>
      {readOnly && <span className="text-secondary">An editor role is required to run tests.</span>}
      {generation && !currentTests && <span role="status" className="text-warning">Outdated tests. Generate fresh cases to run them.</span>}
    </div>
    {error?.key === key && <p role="alert" className="mt-3 rounded-md bg-negative-bg p-2 wrap-anywhere text-negative">{error.message}</p>}
    {!currentTests && !pending && !generation && error?.key !== key && <EmptyState compact title="No generated tests yet">
      Generate tests to review sample requests and their expected statuses before running the suite.
    </EmptyState>}

    {generation && <div className="mt-4 min-w-0 space-y-2.5">
      <h3 ref={generatedHeading} tabIndex={-1} className="text-sm font-semibold">Generated tests ({generation.tests.length})</h3>
      {lastRun && <p role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-line bg-background px-3 py-2">
        <strong>Latest run</strong>
        <span>Total {lastRun.summary.total}</span><span className="text-positive">Passed {lastRun.summary.passed}</span>
        <span className="text-negative">Failed {lastRun.summary.failed}</span><span className="text-warning">Errors {lastRun.summary.errors}</span>
        <span className="font-mono text-xs text-secondary">Duration {lastRun.summary.durationMs.toFixed(1)} ms</span>
      </p>}
      <ul className="divide-y divide-line rounded-md border border-line">
        {generation.tests.map((test) => {
          const result = resultById.get(test.id);
          const expected = test.assertions.find((assertion) => assertion.type === "status")?.expected;
          return <li key={test.id} className="min-w-0 px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {result ? <ExecutionBadge status={result.status} /> : <StatusBadge>Not run</StatusBadge>}
              <h4 className="min-w-0 flex-1 font-medium wrap-anywhere">{test.name}</h4>
              <p className="font-mono text-xs text-secondary">Expected {expected ?? "—"} · Actual {result?.response?.statusCode ?? "—"}</p>
              <Button variant="quiet" disabled={!currentTests || pending !== null || readOnly || !environmentReady} aria-label={`Run ${test.name}`} onClick={() => run(test.id)}><Play size={13} aria-hidden="true" />{pending?.testId === test.id ? "Running…" : "Run test"}</Button>
            </div>
            <ResultDetails label={result?.response ? "Inspect request and response" : "Inspect request"}>
              {result?.status === "ERROR" && <p className="mb-2 wrap-anywhere text-negative">{result.error.messages.join(" ")}</p>}
              {result && <p className="mb-2 font-mono text-xs text-secondary">Duration {result.durationMs.toFixed(1)} ms</p>}
              {result && result.assertionResults.length > 0 && <div className="mb-2"><AssertionResults results={result.assertionResults} /></div>}
              {!result && test.assertions.length > 1 && <p className="mb-2 text-secondary">{test.assertions.length - 1} additional sample response assertions.</p>}
              <p className="mb-2 wrap-anywhere font-mono text-xs text-secondary">{test.request.method} {test.request.url}
                {test.request.timeoutMs !== undefined && ` · Timeout ${test.request.timeoutMs} ms`}</p>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="min-w-0"><h5 className="mb-1 text-xs font-medium">Generated request body</h5><CodeViewer className="max-h-56" text={test.request.body === undefined ? "Empty body" : JSON.stringify(test.request.body, null, 2)} json={test.request.body !== undefined} /></div>
                {result?.response && <div className="min-w-0"><h5 className="mb-1 text-xs font-medium">Captured response body</h5><CodeViewer className="max-h-56" text={result.response.bodyFormat === "json" ? JSON.stringify(result.response.body, null, 2) : formatBody(result.response.body)} json={result.response.bodyFormat === "json"} /></div>}
              </div>
              {test.request.headers && Object.keys(test.request.headers).length > 0 &&
                <ResultDetails label="Request headers"><CodeViewer text={JSON.stringify(test.request.headers, null, 2)} json className="max-h-56" /></ResultDetails>}
              {result?.response?.headers.length ? <ResultDetails label="Response headers">
                <CodeViewer text={result.response.headers.map(([key, value]) => `${key}: ${value}`).join("\n")} className="max-h-56" />
              </ResultDetails> : null}
            </ResultDetails>
          </li>;
        })}
      </ul>
    </div>}
    </section>
    <section aria-labelledby={`${id}-assertions`} className="min-w-0 space-y-3 rounded-lg border border-line bg-panel p-3 sm:p-4">
      <h2 id={`${id}-assertions`} className="studio-section-title">Response Assertions</h2>
      <p className="text-secondary">Check the current request against expectations you define. This run keeps the request as configured.</p>
      <AssertionEditor drafts={responseDrafts} onChange={setResponseDrafts} limit={MAX_PLAYGROUND_ASSERTIONS} disabled={pending !== null} />
      <label className="flex items-center gap-2 text-secondary">
        <input type="checkbox" className="studio-check" checked={applyToSample} disabled={pending !== null}
          onChange={(event) => setApplyToSample(event.target.checked)} />
        Also apply to the unmodified sample in generated tests
      </label>
      <Button variant="primary" disabled={pending !== null || !responseDrafts.length || readOnly || !environmentReady} onClick={runResponse}>
        <Play size={14} aria-hidden="true" />{pending?.action === "assert" ? "Running assertions…" : "Run response assertions"}
      </Button>
      {staleResponseRun && <p role="status" className="text-warning">Outdated assertion results. Run the response assertions again.</p>}
      {responseRun?.error && <p role="alert" className="wrap-anywhere text-negative"><ExecutionBadge status="ERROR" /> {responseRun.error}</p>}
      {responseRun?.result && <div className="space-y-2">
        <p role="status" className="flex flex-wrap items-center gap-2"><ExecutionBadge status={responseRun.result.status} />
          <span className="font-mono text-xs text-secondary">{responseRun.result.response && `HTTP ${responseRun.result.response.statusCode} · `}{responseRun.result.durationMs.toFixed(1)} ms</span>
        </p>
        {responseRun.result.status === "ERROR" && <p className="wrap-anywhere text-negative">{responseRun.result.error.messages.join(" ")}</p>}
        {responseRun.result.assertionResults.length > 0 && <AssertionResults results={responseRun.result.assertionResults} />}
      </div>}
    </section>
  </div>;
}
