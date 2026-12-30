/**
 * Purpose: Converts checked playground field settings into bounded engine-generated test cases.
 */

import { generateTests, type AuthTestRules, type FieldRules } from "@/engine/generator/testGenerator";
import type { RequestAuth } from "@/engine/types/request.types";
import { variableNames, type VariableBindings } from "@/engine/chaining/variableResolver";
import type { TestCase } from "@/engine/types/test.types";
import { invalid, isObject, resolvePlaygroundRequest, type Validation } from "./playground-server";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_TESTS, MAX_TEST_CONFIG_BYTES } from "./playground-test-config";
import { checkPlaygroundAssertions } from "./playground-assertion-server";
import { playgroundRedactor } from "./playground-output-redaction";

// Match the sandbox format using the first eligible dot, without backtracking across dots.
const emailPattern = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

function isHttpStatus(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599;
}

function isBoundary(value: unknown, forLength: boolean): value is number {
  return typeof value === "number" && Number.isFinite(value) &&
    (!forLength || (Number.isInteger(value) && value >= 0 && value <= MAX_BOUNDARY_LENGTH));
}

function validateAuthRules(input: unknown, base: RequestAuth | undefined, url: string, bindings?: VariableBindings, local = false): Validation<AuthTestRules | undefined> {
  if (input === undefined) return { ok: true, value: undefined };
  if (!base || !isObject(input)) return invalid("Configure the valid credentials in Auth before adding authentication tests.");
  const rules: AuthTestRules = {};
  if (input.missingStatus !== undefined) {
    if (!isHttpStatus(input.missingStatus)) return invalid("Enter an HTTP status from 100 to 599 for missing credentials.");
    rules.missingStatus = input.missingStatus;
  }

  const usedCredentials = new Set([JSON.stringify(base)]);
  for (const variant of ["invalid", "expired", "insufficient"] as const) {
    const entry = input[variant];
    if (entry === undefined) continue;
    const label = variant === "insufficient" ? "Lower-privilege credentials" : `${variant[0].toUpperCase()}${variant.slice(1)} credentials`;
    if (!isObject(entry) || !isHttpStatus(entry.expectedStatus)) return invalid(`${label} need an HTTP status from 100 to 599.`);
    const auth = resolvePlaygroundRequest({ url, method: "GET", auth: entry.credentials }, bindings, local);
    if (!auth.ok) return invalid(`${label} need a supplied credential. ${auth.message}`);
    const authValue = auth.value.auth;
    if (!authValue) return invalid(`${label} need a supplied credential.`);
    if (base.type !== authValue.type || (base.type === "api-key" && authValue.type === "api-key" &&
        (base.location !== authValue.location || base.name !== authValue.name))) {
      return invalid(`${label} must use the configured auth scheme and location.`);
    }
    const fingerprint = JSON.stringify(authValue);
    if (usedCredentials.has(fingerprint)) return invalid("Supply different credentials for each authentication scenario.");
    usedCredentials.add(fingerprint);
    rules[variant] = { credentials: authValue, expectedStatus: entry.expectedStatus };
  }
  return { ok: true, value: rules };
}

export function preparePlaygroundTests(config: unknown, bindings?: VariableBindings, local = false): Validation<TestCase[]> {
  if (!isObject(config)) return invalid("The test configuration must be a JSON object.");

  const baseRequest = resolvePlaygroundRequest(config.request, bindings, local);
  if (!baseRequest.ok) return baseRequest;
  const payload = baseRequest.value.payload;
  if (payload?.kind === "binary" || (payload?.kind === "multipart" && payload.parts.some((part) => "file" in part))) {
    return invalid("File content cannot be reused in generated suites. Use Send or standalone response assertions for uploads.");
  }
  const authRules = validateAuthRules(config.authRules, baseRequest.value.auth, baseRequest.value.url, bindings, local);
  if (!authRules.ok) return authRules;
  const { successStatus, fields } = config;
  if (!isHttpStatus(successStatus)) return invalid("Expected successful status must be a whole number from 100 to 599.");
  const sampleAssertions = checkPlaygroundAssertions(config.sampleAssertions ?? [], baseRequest.value, true);
  if (!sampleAssertions.ok) return invalid(playgroundRedactor([baseRequest.value]).text(sampleAssertions.message));
  if (sampleAssertions.value.some((rule) => rule.type === "status" && rule.expected !== successStatus)) {
    return invalid("Sample response status assertions must match the expected success status.");
  }
  if (!Array.isArray(fields)) return invalid("Field settings must be a JSON array.");
  if (payload && fields.length) return invalid("Field mutation rules require a JSON request body. Other formats support the unmodified sample and authentication scenarios.");
  if (fields.length >= MAX_PLAYGROUND_TESTS) {
    return invalid(`Supply at most ${MAX_PLAYGROUND_TESTS - 1} field rule sets.`);
  }

  const { body } = baseRequest.value;
  const rules = new Map<string, FieldRules>();
  for (const entry of fields as unknown[]) {
    if (!isObject(entry) || typeof entry.field !== "string") return invalid("Each field rule set needs a field name.");

    const { field, invalidStatus, required, nonEmpty, expectedType, email, min, max } = entry;
    const label = `Field ${JSON.stringify(field)}.`;
    if (!isObject(body) || !Object.hasOwn(body, field) || rules.has(field)) {
      return invalid(`${label} Field names must be unique and present in the top-level JSON body.`);
    }
    if (!isHttpStatus(invalidStatus)) return invalid(`${label} Expected invalid status must be a whole number from 100 to 599.`);
    if ([required, nonEmpty, email].some((flag) => flag !== undefined && typeof flag !== "boolean")) {
      return invalid(`${label} Required, non-empty, and email settings must be true or false.`);
    }

    const value = body[field];
    const bodyTemplate = isObject(config.request) && isObject(config.request.body) ? config.request.body : {};
    if ((email || min !== undefined || max !== undefined) && bindings?.secrets?.size &&
        variableNames(JSON.stringify(bodyTemplate[field] ?? "")).some((name) => bindings.secrets?.has(name))) {
      return invalid(`${label} Format and boundary rules need a public sample value.`);
    }
    const type = jsonType(value);
    if (expectedType !== undefined && (!JSON_TYPES.some((item) => item === expectedType) || expectedType !== type)) {
      return invalid(`${label} The sample value must match the expected JSON data type.`);
    }
    if (email && (typeof value !== "string" || !emailPattern.test(value))) {
      return invalid(`${label} Email validation needs a valid email in the sample body.`);
    }
    if (nonEmpty && (typeof value === "string" || Array.isArray(value) ? value.length === 0 : !isObject(value) || Object.keys(value).length === 0)) {
      return invalid(`${label} Non-empty validation needs a non-empty string, array, or object in the sample body.`);
    }

    if (min !== undefined || max !== undefined) {
      const measure = typeof value === "number" ? value : typeof value === "string" || Array.isArray(value) ? value.length : null;
      if (measure === null) return invalid(`${label} Boundaries require a number, string, or array.`);
      const forLength = type !== "number";
      if ((min !== undefined && !isBoundary(min, forLength)) || (max !== undefined && !isBoundary(max, forLength))) {
        return invalid(`${label} Use finite numeric bounds or whole lengths from 0 to ${MAX_BOUNDARY_LENGTH}.`);
      }
      if ((typeof min === "number" && measure < min) || (typeof max === "number" && measure > max)) {
        return invalid(`${label} The sample value must be between the configured boundaries.`);
      }
      // A length variant can repeat existing array elements. Limit the expanded value before generation.
      if (Array.isArray(value) && typeof max === "number" && value.some((item) =>
        (JSON.stringify(item).length + 1) * (max + 1) > MAX_TEST_CONFIG_BYTES)) {
        return invalid(`${label} Use smaller array items or a lower maximum length.`);
      }
    }

    rules.set(field, {
      requiredStatus: required ? invalidStatus : undefined,
      emptyStatus: nonEmpty ? invalidStatus : undefined,
      type: expectedType === type ? { expected: type, invalidStatus } : undefined,
      format: email ? { pattern: emailPattern, invalidValue: "invalid-email", invalidStatus } : undefined,
      bounds: {
        min: typeof min === "number" ? { value: min, atStatus: successStatus, outsideStatus: invalidStatus } : undefined,
        max: typeof max === "number" ? { value: max, atStatus: successStatus, outsideStatus: invalidStatus } : undefined,
      },
    });
  }

  let tests: TestCase[];
  try {
    tests = generateTests(baseRequest.value, successStatus, Object.fromEntries(rules), authRules.value);
    // The engine returns the unmodified sample first. Mutated requests keep their own expected statuses.
    tests[0].assertions = [...tests[0].assertions, ...sampleAssertions.value.filter((rule) => rule.type !== "status")];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return invalid("The JSON sample is too deeply nested or too large to generate tests.");
  }
  if (tests.length > MAX_PLAYGROUND_TESTS) return invalid(`Generate at most ${MAX_PLAYGROUND_TESTS} tests by selecting fewer rules.`);
  return { ok: true, value: tests };
}
