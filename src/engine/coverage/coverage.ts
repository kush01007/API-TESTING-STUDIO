/** Purpose: Measures configured tests and observed executions against a bounded endpoint inventory. */

import type { Field } from "../discovery/source";
import type { AssertionDefinition } from "../types/assertion.types";
import type { TestCase } from "../types/test.types";

export type Contract = {
  kind: "Discovered" | "OpenAPI" | "Postman";
  source?: string; key?: string; revision?: string; fields?: Field[]; auth?: boolean;
  success?: number; invalid?: number; hash?: string; file?: string; line?: number;
  change?: "Modified" | "Missing from scan"; observedAt?: string; latest?: string;
};
export type Registration = {
  id: string; name: string; method: string; url: string; revision: string; contract?: Contract; auth?: boolean;
};
export type Definition = {
  id: string; name: string; revision: string; requestId?: string | null; workflow?: boolean;
  cases: (Pick<TestCase, "name" | "request" | "assertions"> & { id?: string; requestId?: string | null; retained?: boolean })[];
};
export type Observation = {
  id: string; date: string; day: string; name: string; kind: string; source: string; environment: string | null;
  method: string | null; url: string | null; requestId: string | null; definitionId: string | null;
  revision: string | null; position: number | null; testId?: string | null; status: string; http: number | null; assertions: number;
};
export const scenarioNames = ["Positive", "Negative", "Validation", "Boundary", "Authentication"] as const;
export type Scenario = typeof scenarioNames[number];
export type Gap = { scenario: Scenario; label: string; covered: boolean; executed: boolean };
export type CoverageStatus = "Untested" | "Partial" | "Covered" | "Stale" | "Not run";
export const coverageStates: CoverageStatus[] = ["Untested", "Not run", "Partial", "Covered", "Stale"];

export function endpointKey(method: string | null, url: string | null) {
  if (!method || !url || !/^[A-Z]+$/i.test(method)) return "";
  const path = url.trim().split(/[?#]/, 1)[0]
    .replace(/^https?:\/\/[^/]+/i, "").replace(/^\{\{[^{}]+\}\}(?=\/|$)/, "");
  if (path && !path.startsWith("/")) return "";
  const normalized = path.replace(/\/+$/, "").split("/").map((segment) =>
    /^(?::[\w.-]+|\{[\w.-]+\}|\{\{[\w.-]+\}\}|\[[\w.-]+\])$/.test(segment) ? "{}" : segment).join("/");
  return method.toUpperCase() + " " + (normalized || "/");
}

function matches(template: string, actual: string) {
  const parts = actual.split("/");
  const expected = template.split("/");
  return parts.length === expected.length && expected.every((part, index) => part === parts[index] || part === "{}" && !!parts[index]);
}

export function statusOf(assertions: readonly AssertionDefinition[]) {
  return assertions.find((item) => item.type === "status")?.expected;
}

export function scenarioOf(test: Definition["cases"][number]) {
  const status = statusOf(test.assertions);
  if (status === undefined) return [];
  const names: string[] = [];
  if (status >= 200 && status < 300) names.push("Positive");
  if (status >= 400 && status < 500) names.push("Negative");
  if (status === 401 || status === 403) names.push("Authentication");
  const field = /^(Missing required field|Invalid data type|Invalid format|Invalid enum|Empty value|At minimum|At maximum|Below minimum|Above maximum): (.+)$/.exec(test.name.replace(/ · review$/, ""));
  if (field && (status >= 400 && status < 500 || field[1].startsWith("At ") && names.includes("Positive"))) {
    names.push(field[1].includes("min") || field[1].includes("max") ? "Boundary" : "Validation", field[0]);
  }
  return names;
}

function requirements(requests: Registration[], scenarios: Set<string>) {
  const gaps = new Map<string, Scenario>([["Positive", "Positive"]]);
  for (const request of requests) {
    const { contract, auth } = request;
    if (auth || contract?.auth) gaps.set("Authentication", "Authentication");
    for (const field of contract?.fields ?? []) {
      if (field.required) gaps.set("Missing required field: " + field.name, "Validation");
      if (field.type) gaps.set("Invalid data type: " + field.name, "Validation");
      if (field.email) gaps.set("Invalid format: " + field.name, "Validation");
      if (field.min !== undefined) {
        gaps.set("At minimum: " + field.name, "Boundary");
        if (field.type === "number" || field.min > 0) gaps.set("Below minimum: " + field.name, "Boundary");
      }
      if (field.max !== undefined) {
        gaps.set("At maximum: " + field.name, "Boundary");
        gaps.set("Above maximum: " + field.name, "Boundary");
      }
    }
    if (contract?.invalid) gaps.set("Negative", "Negative");
  }
  if (gaps.size > 1) gaps.set("Negative", "Negative");
  for (const name of scenarioNames) if (scenarios.has(name) && ![...gaps.values()].includes(name)) gaps.set(name, name);
  return gaps;
}

function inventoryEntry(key: string) {
  return {
    key, method: key.split(" ")[0], requests: [] as Registration[],
    suites: new Map<string, { id: string; name: string; workflow: boolean; count: number; revision: string }>(),
    cases: new Map<string, { name: string; scenarios: string[]; ran: boolean; retained?: boolean }>(),
    assertions: new Set<string>(), evidence: [] as Observation[], days: new Set<string>(),
    successful: false, checked: false, observed: false, last: null as string | null,
  };
}

export function calculateCoverage(requests: Registration[], definitions: Definition[], history: Observation[]) {
  const inventory = new Map<string, ReturnType<typeof inventoryEntry>>();
  const links = new Map<string, string>();
  const templates = new Map<string, string[]>();
  let unknown = 0;
  for (const request of requests) {
    const key = endpointKey(request.method, request.url);
    if (!key) { unknown++; continue; }
    if (!inventory.has(key)) {
      inventory.set(key, inventoryEntry(key));
      if (key.includes("{}")) {
        const group = key.split("/").length + key.split(" ")[0];
        templates.set(group, [...(templates.get(group) ?? []), key]);
      }
    }
    inventory.get(key)!.requests.push(request);
    links.set(request.id, key);
  }
  const resolved = new Map<string, string>();
  function resolve(method: string | null, url: string | null, id?: string | null) {
    const key = endpointKey(method, url);
    const linked = id && links.get(id);
    if (linked && matches(linked, key)) return linked;
    if (inventory.has(key)) return key;
    if (!key || resolved.has(key)) return resolved.get(key);
    const candidates = templates.get(key.split("/").length + key.split(" ")[0])?.filter((t) => matches(t, key));
    const match = candidates?.length === 1 ? candidates[0] : "";
    resolved.set(key, match);
    return match;
  }
  const caseLinks = new Map<string, string>();
  const caseIds = new Map<string, string>();
  for (const def of definitions) {
    def.cases.forEach((test, index) => {
      const key = resolve(test.request.method, test.request.url, test.requestId ?? def.requestId);
      const entry = key && inventory.get(key);
      if (!entry || !test.assertions.length) return;
      const suite = entry.suites.get(def.id) ?? { id: def.id, name: def.name, workflow: !!def.workflow, count: 0, revision: def.revision };
      suite.count++;
      entry.suites.set(def.id, suite);
      const id = def.id + ":" + index;
      entry.cases.set(id, { name: test.name, scenarios: scenarioOf(test), ran: false, retained: test.retained });
      caseLinks.set(id, key);
      if (test.id) caseIds.set(def.id + ":" + test.id, id);
      for (const rule of test.assertions) entry.assertions.add(rule.type);
    });
  }
  let unmatched = 0;
  for (const run of history) {
    const id = run.testId ? caseIds.get(run.definitionId + ":" + run.testId) ?? "" : run.definitionId + ":" + run.position;
    const current = caseLinks.get(id);
    const sameRevision = current && inventory.get(current)?.suites.get(run.definitionId!)?.revision === run.revision;
    const key = resolve(run.method, run.url, run.requestId);
    const entry = key && inventory.get(key);
    if (!entry) { unmatched++; continue; }
    if (entry.evidence.length < 10) entry.evidence.push(run);
    if ((run.status !== "PASS" && run.status !== "FAIL") || run.http === null) continue;
    entry.last ??= run.date;
    if (run.source === "MONITORING") { entry.checked = true; continue; }
    if (run.kind === "REQUEST" && !run.assertions) continue;
    entry.observed = true;
    entry.days.add(run.day);
    if (run.status === "PASS") entry.successful = true;
    if (sameRevision && current === key) {
      const test = entry.cases.get(id);
      if (test && test.name === run.name) test.ran = true;
    }
  }
  const endpoints = [...inventory.values()].map((entry) => {
    const cases = [...entry.cases.values()];
    const configured = new Set(cases.flatMap((test) => test.scenarios));
    const exercised = new Set(cases.filter((test) => test.ran).flatMap((test) => test.scenarios));
    const gaps: Gap[] = [...requirements(entry.requests, configured)].map(([label, scenario]) =>
      ({ label, scenario, covered: configured.has(label), executed: exercised.has(label) }));
    const changes = entry.requests.filter((row) => row.contract?.change);
    const stale = changes.some((row) => row.contract?.change === "Modified" &&
      [...entry.suites.values()].some((suite) => !row.contract?.observedAt || suite.revision <= row.contract.observedAt));
    const status: CoverageStatus = stale ? "Stale" : !cases.length ? "Untested" : !entry.observed ? "Not run"
      : gaps.every((gap) => gap.executed) && cases.every((test) => test.ran) ? "Covered" : "Partial";
    return { ...entry, cases, gaps, stale, status, days: [...entry.days], suites: [...entry.suites.values()],
      assertions: [...entry.assertions], notRun: cases.filter((test) => !test.ran).length,
      neverRun: cases.filter((test) => test.retained === false && !test.ran).length };
  });
  return { endpoints, unknown, unmatched };
}

export type CoveredEndpoint = ReturnType<typeof calculateCoverage>["endpoints"][number];

export function coverageSummary(rows: CoveredEndpoint[]) {
  const count = (condition: (row: CoveredEndpoint) => boolean) => rows.filter(condition).length;
  const total = rows.length;
  const tested = count((row) => !!row.cases.length);
  const gaps = rows.flatMap((row) => row.gaps);
  const days = new Map<string, number>();
  for (const row of rows) for (const day of row.days) days.set(day, (days.get(day) ?? 0) + 1);
  return { total, tested, untested: total - tested, executed: count((row) => row.observed),
    passed: count((row) => row.successful), asserted: count((row) => !!row.assertions.length),
    stale: count((row) => row.stale), notRun: rows.reduce((sum, row) => sum + row.notRun, 0),
    neverRun: rows.reduce((sum, row) => sum + row.neverRun, 0),
    scenarios: gaps.length, covered: gaps.filter((gap) => gap.covered).length,
    exercised: gaps.filter((gap) => gap.executed).length, days: Object.fromEntries(days) };
}
