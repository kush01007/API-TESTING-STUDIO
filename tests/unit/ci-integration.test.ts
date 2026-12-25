/** Purpose: Validates token generation, workflow trust boundaries and failure report encoding. */

import { expect, test, vi } from "vitest";
import { parse } from "yaml";
import { digest, issueCiSecret } from "@/services/ci-credentials";
import { ciJUnit } from "@/services/ci-report";
import { generateStudioWorkflow, type WorkflowOptions } from "@/features/workspace/ci-workflow";

vi.mock("server-only", () => ({}));

const options: WorkflowOptions = {
  repository: "owner/studio", sha: "a".repeat(40), kind: "suite", project: "00000000-0000-4000-8000-000000000001",
  definition: "00000000-0000-4000-8000-000000000002", branches: ["main"], push: true, pull: true,
  cancelSuperseded: true, timeout: 600, allowFailure: false,
};

test("creates unique access tokens with hash-only storage fields", () => {
  const first = issueCiSecret();
  const next = issueCiSecret();
  expect(first.secret).toMatch(/^studio_ci_[A-Za-z0-9_-]{43}$/);
  expect(first.hash).toBe(digest(first.secret));
  expect(first.prefix).toBe(first.secret.slice(0, 16));
  expect(next.hash).not.toBe(first.hash);
});

test("emits a pinned secret reference and skips fork pull requests", () => {
  const yaml = generateStudioWorkflow(options);
  const workflow = parse(yaml);
  expect(workflow.on.push.branches).toEqual(["main"]);
  expect(workflow.on.pull_request.branches).toEqual(["main"]);
  expect(workflow.on.pull_request_target).toBeUndefined();
  expect(workflow.permissions).toEqual({});
  expect(workflow.jobs.studio.uses).toContain("@"+ options.sha);
  expect(workflow.jobs.studio.if).toContain("head.repo.full_name == github.repository");
  expect(workflow.jobs.studio.secrets["studio-token"]).toBe("${{ secrets.STUDIO_TOKEN }}");
  expect(generateStudioWorkflow({ ...options, sha: "main" })).toBe("");
  expect(generateStudioWorkflow({ ...options, branches: ["main\njobs: {}"] })).toBe("");
});

test("reports failed and cancelled cases with escaped evidence", () => {
  const xml = ciJUnit({ id: options.definition, state: "FAILED", projectId: options.project,
    createdAt: new Date(0), startedAt: new Date(0), finishedAt: new Date(250),
    result: { results: [{ name: "<response>", status: "FAIL", error: { messages: ["A & B"] } },
      { name: "Stopped", status: "CANCELLED" }] } });
  expect(xml).toContain('failures="1"');
  expect(xml).toContain('skipped="1"');
  expect(xml).toContain("&lt;response&gt;");
  expect(xml).toContain("A &amp; B");
});
