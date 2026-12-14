/** Purpose: Checks Phase 3 engine workflows against the developer's running local sandbox. */

import assert from "node:assert/strict";
import { generateTests } from "../../src/engine/generator/testGenerator";
import { runSuite } from "../../src/engine/runner/suiteRunner";
import { runWorkflow } from "../../src/engine/chaining/workflowRunner";
import { executeRequest } from "../../src/engine/executor/requestExecutor";
import { detectRegression } from "../../src/engine/regression/regressionDetector";
import { sandboxWorkflow } from "../../src/features/playground/playground-workflow-example";
import { importOperations } from "../../src/lib/imports/openApiMapping";

async function main() {
  const request = { method: "POST", url: "http://127.0.0.1:4000/api/register", body: { email: "phase-three@example.test", password: "local-check" } };
  const suite = await runSuite(generateTests(request, 201, { email: { requiredStatus: 400 } }));
  assert.equal(suite.summary.passed, 1);
  assert.equal(suite.summary.failed, 1, "The sandbox's intentional missing-email bug must remain a real FAIL");
  assert.equal(suite.summary.errors, 0);
  const workflow = await runWorkflow(sandboxWorkflow);
  assert.equal(workflow.status, "PASS");
  assert.equal(workflow.summary.passed, 4);
  const previous = await executeRequest({ method: "GET", url: "http://127.0.0.1:4000/api/regression/product" });
  const current = await executeRequest({ method: "GET", url: "http://127.0.0.1:4000/api/regression/product" });
  assert.equal(previous.kind, "response");
  assert.equal(current.kind, "response");
  if (previous.kind === "response" && current.kind === "response") {
    const comparison = detectRegression(previous, current, { compareValues: true, toleranceMs: 1000, tolerancePercent: 1000 });
    assert.notEqual(comparison.status, "REGRESSION");
  }
  for (const format of ["json", "yaml"] as const) {
    const source = format === "json" ? JSON.stringify({ openapi: "3.1.0", info: { title: "Local", version: "1" }, paths: { "/api/products": { get: { responses: { "200": { description: "Products" } } } } } })
      : "openapi: 3.0.3\ninfo:\n  title: Local\n  version: '1'\npaths:\n  /api/products:\n    get:\n      responses:\n        '200':\n          description: Products";
    const operations = importOperations(source, format);
    assert.equal(operations[0].method, "GET");
    assert.equal(operations[0].path, "/api/products");
  }
  console.log("PASS local sandbox: real suite PASS/FAIL, four-step variable handoff, regression comparison, JSON/YAML OpenAPI mapping");
}

void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Sandbox check failed"); process.exitCode = 1; });
