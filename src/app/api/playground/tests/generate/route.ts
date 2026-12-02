/**
 * Purpose: Previews validated sandbox test cases without executing them.
 */

import { playgroundJson, readPlaygroundJson } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request, MAX_TEST_CONFIG_BYTES);
  const tests = input.ok ? preparePlaygroundTests(input.value) : input;
  return tests.ok ? playgroundJson({ tests: tests.value }) : playgroundJson({ message: tests.message }, tests.status);
}
