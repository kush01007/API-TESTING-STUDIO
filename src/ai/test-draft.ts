/** Purpose: Defines bounded, editable AI proposals independently of any provider. */

import type { TestCase } from "@/engine/types/test.types";
import type { RequestMethod } from "@/features/workspace/workspace-data";

export const aiSources = ["request", "response", "saved", "openapi", "schema", "source", "description", "curl"] as const;
export const aiCategories = ["Happy path", "Negative", "Required fields", "Types and formats", "Null and empty", "Boundaries",
  "Authentication", "Schema", "Business rules", "Pagination and filtering", "Response consistency"] as const;
export const aiLanguages = ["Auto", "JavaScript / TypeScript", "Python", "Java", "C#", "PHP", "Go", "Other"] as const;
export type AiSource = typeof aiSources[number];
export type AiCase = { test: TestCase; category: string; description: string; expected: string; assumption: string; review: boolean; duplicate: boolean };
export type AiEndpoint = { method: RequestMethod; path: string; name: string; evidence: string; assumption: string };
export type AiDraftResult = {
  id: string; revision: string; model: string; source: AiSource; createdAt: string;
  cases: AiCase[]; endpoints: AiEndpoint[]; gaps: string[]; refs: { id: string; revision: string }[]; warnings: string[];
};
export const maxAiCases = 20;
export const maxAiSourceBytes = 40 * 1024;
export const aiDefaults = [aiCategories[0], aiCategories[2], aiCategories[4]];
