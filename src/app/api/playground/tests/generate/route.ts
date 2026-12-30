/**
 * Purpose: Previews validated test cases without sending outbound requests.
 */

import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundExecution } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_TEST_CONFIG_BYTES, false);
  const tests = input.ok ? preparePlaygroundTests(input.value.data, input.value.bindings, !!input.value.local) : input;
  if (!tests.ok) return playgroundJson({ message: tests.message }, tests.status);
  const redact = playgroundRedactor(tests.value.map((test) => test.request));
  return playgroundJson({ tests: tests.value.map((test) => ({
    ...test, name: redact.text(test.name), request: redact.preview(test.request),
    // Preview additional assertion kinds without echoing user-supplied expected values or schemas.
    assertions: test.assertions.map((rule) => rule.type === "status" ? rule : { type: rule.type }),
  })) });
}
