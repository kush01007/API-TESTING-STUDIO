/**
 * Purpose: Defines engine-level TypeScript types for chained workflow steps and variable mappings.
 */

import type { AssertionDefinition, AssertionResult } from "./assertion.types";
import type { HttpRequest, JsonValue } from "./request.types";
import type { HttpResponse } from "./response.types";

export const MAX_WORKFLOW_STEPS = 10;
export const MAX_WORKFLOW_TIMEOUT_MS = 60_000;

export interface VariableExtraction {
  name: string;
  path: string;
  sensitive?: boolean;
}

export interface WorkflowVariable extends VariableExtraction {
  value: JsonValue;
}

export interface WorkflowStep {
  id: string;
  name: string;
  request: HttpRequest;
  assertions: readonly AssertionDefinition[];
  extract?: readonly VariableExtraction[];
  continueOnFailure?: boolean;
}

export interface WorkflowConfig {
  steps: readonly WorkflowStep[];
  timeoutMs: number;
}

export interface WorkflowStepResult {
  id: string;
  name: string;
  status: "PASS" | "FAIL" | "ERROR" | "SKIPPED" | "CANCELLED";
  durationMs: number;
  request?: HttpRequest;
  response?: HttpResponse;
  assertions: AssertionResult[];
  variables: WorkflowVariable[];
  message?: string;
}

export interface WorkflowResult {
  status: "PASS" | "FAIL" | "ERROR" | "CANCELLED";
  durationMs: number;
  steps: WorkflowStepResult[];
  summary: { total: number; passed: number; failed: number; errors: number; skipped: number; cancelled?: number };
}
