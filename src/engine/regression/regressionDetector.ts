/**
 * Purpose: Summarizes response differences and separates breaking changes from other changes.
 */

import type { HttpResponse } from "../types/response.types";
import { compareResponses, type RegressionDifference, type RegressionOptions, type RegressionSeverity } from "./resultComparator";

export interface RegressionResult {
  status: "UNCHANGED" | "CHANGED" | "REGRESSION";
  differences: RegressionDifference[];
  counts: Record<RegressionSeverity, number>;
}

export function detectRegression(baseline: HttpResponse, current: HttpResponse, options?: RegressionOptions): RegressionResult {
  const differences = compareResponses(baseline, current, options);
  const counts = { breaking: 0, nonBreaking: 0, informational: 0 };
  for (const { severity } of differences) counts[severity]++;
  return { status: counts.breaking ? "REGRESSION" : differences.length ? "CHANGED" : "UNCHANGED", differences, counts };
}
