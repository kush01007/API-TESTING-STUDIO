/**
 * Purpose: Generates and runs registration tests against the local development sandbox.
 */

import { generateTests } from "../../src/engine/generator/testGenerator";
import { runSuite } from "../../src/engine/runner/suiteRunner";

async function main(): Promise<void> {
  const tests = generateTests(
    {
      url: "http://127.0.0.1:4000/api/register",
      method: "POST",
      body: { email: "dev@example.test", password: "example-password" },
    },
    201,
    {
      email: {
        requiredStatus: 400,
        type: { expected: "string", invalidStatus: 400 },
        format: { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, invalidValue: "invalid-email", invalidStatus: 400 },
      },
      password: {
        requiredStatus: 400,
        emptyStatus: 400,
        type: { expected: "string", invalidStatus: 400 },
      },
    },
  );
  const { results, summary } = await runSuite(tests);

  for (const result of results) {
    const detail = result.status === "ERROR"
      ? `${result.error.kind} (${result.error.messages.join(" ")})`
      : result.assertionResults[0].message;
    console.log(`${result.status}  ${result.name} — ${detail}`);
  }

  const { total, passed, failed, errors, durationMs } = summary;
  console.log(`\n${total} tests | ${passed} passed | ${failed} failed | ${errors} errors | ${durationMs.toFixed(2)} ms`);
  if (failed > 0 || errors > 0) process.exitCode = 1;
}

void main().catch(() => {
  console.error("ERROR  Could not complete the registration demonstration.");
  process.exitCode = 1;
});
