/**
 * Purpose: Generates boundary test cases around configured minimum and maximum input constraints.
 */

import type { JsonValue } from "../types/request.types";
import { isEmptyValue } from "./emptyValueTests";
import type { FieldRules, FieldVariation } from "./generator.types";
import { matchesFormat } from "./invalidFormatTests";

function valueAtBoundary(seed: JsonValue, size: number): JsonValue | undefined {
  if (!Number.isFinite(size)) return undefined;
  if (typeof seed === "number") return size;
  if (!Number.isSafeInteger(size) || size < 0) return undefined;

  if (typeof seed === "string") {
    if (size <= seed.length) return seed.slice(0, size);
    if (seed.length > 0) return seed.repeat(Math.ceil(size / seed.length)).slice(0, size);
  }
  if (Array.isArray(seed)) {
    if (size <= seed.length) return seed.slice(0, size);
    if (seed.length > 0) return Array.from({ length: size }, (_, index) => seed[index % seed.length]);
  }
  return undefined;
}

export function boundaryTests(seed: JsonValue, rules: FieldRules): FieldVariation[] {
  if (!rules.bounds) return [];
  const { min, max, step = 1 } = rules.bounds;
  if (min && max && min.value > max.value) return [];

  const variations: FieldVariation[] = [];

  function add(label: string, size: number, expectedStatus: number | undefined): void {
    if (expectedStatus === undefined) return;

    let value: JsonValue | undefined;
    try {
      value = valueAtBoundary(seed, size);
    } catch (error) {
      if (error instanceof RangeError) return;
      throw error;
    }
    if (value === undefined || (rules.emptyStatus !== undefined &&
        isEmptyValue(value) && rules.emptyStatus !== expectedStatus)) return;
    if (rules.format && typeof value === "string" && !matchesFormat(value, rules.format.pattern)) return;

    variations.push({ action: "replace", label, value, expectedStatus });
  }

  // Lengths move by one character or element. Numeric rules can supply a smaller step.
  const offset = typeof seed === "number" ? step : 1;
  if (min) {
    add("At minimum", min.value, min.atStatus);
    const belowMin = min.value - offset;
    if (belowMin < min.value) add("Below minimum", belowMin, min.outsideStatus);
  }
  if (max) {
    add("At maximum", max.value, max.atStatus);
    const aboveMax = max.value + offset;
    if (aboveMax > max.value) add("Above maximum", aboveMax, max.outsideStatus);
  }
  return variations;
}
