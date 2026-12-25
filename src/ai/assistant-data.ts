/** Purpose: Defines the Workbench Assistant's bounded conversation, attachment and proposal contracts. */

import type { JsonValue } from "@/engine/types/request.types";

export const referenceKinds = ["request", "suite", "workflow", "baseline", "execution"] as const;
export const inlineKinds = ["draft", "response", "failure", "workflow-draft", "workflow-evidence", "regression", "source", "openapi"] as const;
export const proposalKinds = ["request", "tests", "assertions", "workflow"] as const;
export type ReferenceKind = typeof referenceKinds[number];
export type InlineKind = typeof inlineKinds[number];
export type AssistantRef = { kind: ReferenceKind; id: string; name: string; revision?: string; caseId?: string };
export type AssistantAttachment = (Omit<AssistantRef, "name" | "revision"> & { name?: string }) |
  { kind: InlineKind; name?: string; value: unknown };
export type DisplayAttachment = { kind: ReferenceKind | InlineKind; name: string; id?: string; caseId?: string; revision?: string };
export type AssistantProposal = { id: string; kind: typeof proposalKinds[number]; title: string; summary: string; data: JsonValue;
  state?: "applied" | "dismissed"; result?: { kind: ReferenceKind; id: string; name: string }; reviewDraftId?: string };
export type AssistantTurn = { id: string; user: string; answer: string; model: string; createdAt: string;
  attachments: DisplayAttachment[]; proposals: AssistantProposal[] };
export type AssistantSummary = { id: string; title: string; version: number; updatedAt: string };
export type AssistantChat = AssistantSummary & { turns: AssistantTurn[] };
export const maxAssistantAttachments = 6;
export const maxAssistantPrompt = 8000;
export const assistantLabels = {
  request: "Saved request", suite: "Test suite", workflow: "Workflow", baseline: "Regression baseline", execution: "History execution",
  draft: "Current request draft", response: "Captured response", failure: "Test or request failure",
  "workflow-draft": "Workflow draft", "workflow-evidence": "Workflow evidence", regression: "Regression differences", source: "Source excerpt", openapi: "OpenAPI specification",
} as const;
