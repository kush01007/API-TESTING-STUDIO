/** Purpose: Builds deterministic gap proposals and saves only explicitly reviewed native test cases. */

import "server-only";
import { endpointKey, scenarioOf, statusOf } from "@/engine/coverage/coverage";
import { generateTests, type FieldRules } from "@/engine/generator/testGenerator";
import type { TestCase } from "@/engine/types/test.types";
import { buildRequestDraft } from "@/features/playground/request-draft";
import { editorValues, idOf, nameOf, optionalId, savedDraft, sensitiveName, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { manualCases, reusableRequest } from "./automation-definitions";
import { requireRevision, storedJson, writeAutomation } from "./automation.service";
import { contractOf } from "./coverage";
import { listOf, matchOperations, objectOf, type Operation, type Snapshot } from "@/engine/contracts/model";
import type { Field } from "@/engine/discovery/source";
import { workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

function expected(value: unknown, first: number, last: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < first || value > last) {
    throw new WorkspaceInputError("Choose an expected HTTP status from " + first + " to " + last + ".");
  }
  return value;
}

function duplicateKey(test: TestCase) {
  return JSON.stringify([test.request, test.assertions]);
}

export async function coverageProposal(tx: WorkspaceTransaction, access: WorkspaceAccess, data: Record<string, unknown>) {
  const projectId = idOf(data.projectId), requestId = idOf(data.requestId);
  const where = { projectId, project: { workspaceId: access.id } };
  const row = await tx.savedRequest.findFirst({ where: { ...where, id: requestId } });
  if (!row) throw workspaceNotFound();
  requireRevision(data.revision, row.updatedAt);
  const contract = contractOf(row.config);
  if (data.observedAt !== contract?.observedAt) throw jsonResponse({ message: "Source evidence changed. Refresh Coverage." }, 409);
  const draft = savedDraft(row);
  if (draft.config.needsSecrets) throw new WorkspaceInputError("Replace missing credentials with environment references in the saved request first.");
  const request = reusableRequest(buildRequestDraft(editorValues(draft)));
  const key = endpointKey(request.method, request.url);
  const suites = await tx.testSuite.findMany({ where: { ...where, requestId }, select: {
    id: true, name: true, updatedAt: true, cases: { select: { definition: true }, orderBy: { position: "asc" } },
  }, take: 101 });
  if (suites.length > 100) throw new WorkspaceInputError("This request has more than 100 suites. Review them in Testing.");
  const existing = suites.flatMap((suite) => suite.cases.map((item) => item.definition as unknown as TestCase));
  const duplicate = new Set(existing.map(duplicateKey));
  const usedNames = new Set(existing.map((test) => test.name.toLowerCase()));
  const matching = (test: TestCase) => endpointKey(test.request.method, test.request.url) === key;
  if (data.action === "preview") {
    const success = expected(data.success, 200, 299);
    const invalid = data.invalid == null ? undefined : expected(data.invalid, 400, 499);
    const missing = data.missing == null ? undefined : expected(data.missing, 401, 403);
    if (missing && (!request.auth || missing === 402)) throw new WorkspaceInputError("Use a saved Auth reference and HTTP 401 or 403.");
    let operation: Operation | undefined;
    let fields = contract?.fields ?? [];
    if (data.versionId) {
      const version = await tx.contractVersion.findFirst({ where: { id: idOf(data.versionId), contract: where } });
      if (!version) throw workspaceNotFound();
      const snapshot = version.snapshot as unknown as Snapshot;
      operation = matchOperations(snapshot, request.method, request.url).find((item) => item.key === data.operation);
      if (!operation || operation.unsupported.length) throw new WorkspaceInputError("Select a supported operation matching the saved request.");
      if (missing && !operation.security.some((group) => group.length)) throw new WorkspaceInputError("This operation does not document authentication.");
      if (invalid && !operation.responses[String(invalid)] && !operation.responses["4XX"] && !operation.responses.default) {
        throw new WorkspaceInputError("Choose a documented invalid-input status or leave it blank.");
      }
      const schema = objectOf(operation.content["application/json"]);
      fields = Object.entries(objectOf(schema.properties)).slice(0, 24).map(([name, raw]) => {
        const prop = objectOf(raw);
        const type = prop.type === "integer" ? "number" : prop.type;
        return { name, required: listOf(schema.required).includes(name), type: type as Field["type"],
          email: prop.format === "email", min: (prop.minimum ?? prop.minLength ?? prop.minItems) as number | undefined,
          max: (prop.maximum ?? prop.maxLength ?? prop.maxItems) as number | undefined };
      });
    }
    const rules: Record<string, FieldRules> = Object.create(null);
    for (const field of fields) {
      if (sensitiveName.test(field.name)) continue;
      const bound = (value?: number) => value !== undefined && Math.abs(value) <= 256
        ? { value, atStatus: success, outsideStatus: invalid } : undefined;
      rules[field.name] = { requiredStatus: field.required ? invalid : undefined,
        type: field.type && invalid ? { expected: field.type, invalidStatus: invalid } : undefined,
        format: field.email && invalid ? { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, invalidValue: "invalid", invalidStatus: invalid } : undefined,
        bounds: { min: bound(field.min), max: bound(field.max) } };
    }
    const selected = Array.isArray(data.gaps) ? new Set(data.gaps) : undefined;
    const covered = new Set(existing.filter(matching).flatMap(scenarioOf));
    const tests = generateTests(request, success, rules, missing ? { missingStatus: missing } : undefined);
    if (operation) {
      const response = operation.responses[String(success)] ?? operation.responses["2XX"] ?? operation.responses.default;
      if (!response) throw new WorkspaceInputError("Select a documented success status.");
      const responseSchema = objectOf(response.content["application/json"]);
      for (const name of listOf(responseSchema.required).slice(0, 10)) {
        if (typeof name === "string" && !objectOf(objectOf(responseSchema.properties)[name]).writeOnly) {
          tests[0].assertions = [...tests[0].assertions, { type: "required-field", path: [name] }];
        }
      }
      const properties = objectOf(objectOf(operation.content["application/json"]).properties);
      const body = objectOf(request.body);
      if (invalid) for (const { name } of fields) {
        const values = listOf(objectOf(properties[name]).enum);
        if (!values.length || !Object.hasOwn(body, name) || sensitiveName.test(name)) continue;
        const sample = body[name];
        const value = typeof sample === "number" ? sample + 1 : typeof sample === "string" ? sample + "-invalid" : undefined;
        if (value !== undefined && !values.includes(value)) tests.push({ id: "enum-" + tests.length, name: "Invalid enum: " + name,
          request: { ...request, body: { ...body, [name]: value } }, assertions: [{ type: "status", expected: invalid }] });
      }
    }
    const cases = tests.filter((test) => {
      const scenarios = scenarioOf(test);
      const label = scenarios.at(-1);
      return !!label && (!selected || selected.has(label) || scenarios.includes("Negative") && selected.has("Negative") && !scenarios.includes("Validation") && !scenarios.includes("Boundary"))
        && (!covered.has(label) || operation || contract?.change === "Modified") && !duplicate.has(duplicateKey(test));
    }).map((test) => ({ ...test, name: usedNames.has(test.name.toLowerCase()) ? test.name.slice(0, 78) + " · review" : test.name }));
    if (!cases.length) throw new WorkspaceInputError("No distinct cases match these gaps. Check the expected statuses, sample body and authentication.");
    if (cases.length > 25) throw new WorkspaceInputError("Select fewer gaps. A suite supports up to 25 cases.");
    return { request, cases, suites: suites.filter((suite) => suite.cases.length + cases.length <= 25)
      .map(({ id, name, updatedAt }) => ({ id, name, revision: updatedAt.toISOString() })) };
  }
  if (data.action !== "save") throw new WorkspaceInputError("Choose preview or save.");
  const reviewed = manualCases(data.cases);
  if (!reviewed.length) throw new WorkspaceInputError("Review at least one case.");
  const suiteId = optionalId(data.suiteId);
  const suite = suites.find((item) => item.id === suiteId);
  if (suiteId && !suite) throw workspaceNotFound();
  const names = new Set(suite?.cases.map(({ definition }) => (definition as unknown as TestCase).name.toLowerCase()));
  for (const test of reviewed) {
    if (!matching(test) || !test.assertions.length || statusOf(test.assertions) === undefined) {
      throw new WorkspaceInputError("Keep each case on the selected endpoint with an expected status.");
    }
    const signature = duplicateKey(test);
    if (duplicate.has(signature) || names.has(test.name.toLowerCase())) throw new WorkspaceInputError("A matching test or case name already exists. Review the proposed cases.");
    duplicate.add(signature);
    names.add(test.name.toLowerCase());
  }
  if (!suite) {
    const name = nameOf(data.name);
    if (await tx.testSuite.findFirst({ where: { ...where, name: { equals: name, mode: "insensitive" } }, select: { id: true } })) {
      throw new WorkspaceInputError("Choose a distinct suite name or append to an existing suite.");
    }
    const created = await writeAutomation(tx, access, projectId, "suites", { name, definition: { requestId, cases: reviewed } });
    return { id: created.id, name };
  }
  const updatedAt = requireRevision(data.suiteRevision, suite.updatedAt);
  if (suite.cases.length + reviewed.length > 25) throw new WorkspaceInputError("A suite supports up to 25 cases.");
  // Preserve existing case IDs, generated rules, and historical result associations.
  await tx.testSuite.update({ where: { ...where, id: suite.id, updatedAt: suite.updatedAt }, data: {
    updatedAt, cases: { create: reviewed.map((test, index) => {
      const position = suite.cases.length + index;
      return { position, name: test.name, definition: storedJson({ ...test, id: "manual-" + (position + 1) }, 64 * 1024) };
    }) },
  } });
  return { id: suite.id, name: suite.name };
}

export type Proposal = { request: TestCase["request"]; cases: TestCase[]; suites: { id: string; name: string; revision: string }[] };
