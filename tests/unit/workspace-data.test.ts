/** Purpose: Checks persistence validation, secret removal, and round trips to the request editor. */

import { expect, test } from "vitest";
import { descriptionOf, editorValues, idOf, nameOf, savedDraft } from "@/features/workspace/workspace-data";

const draft = {
  method: "POST", url: "http://127.0.0.1:4000/api/register?from=url", timeoutMs: 2350,
  config: { headers: [{ key: "Accept", value: "application/json" }], queries: [{ key: "tag", value: "one" }, { key: "tag", value: "two" }],
    body: { profile: { active: true }, empty: null }, auth: { type: "none" } },
};

test("round trips the editor draft and preserves query ordering, nested JSON and explicit null", () => {
  const serialized = savedDraft(draft);
  expect(savedDraft(JSON.parse(JSON.stringify(serialized)))).toEqual(serialized);
  expect(editorValues(serialized)).toMatchObject({
    method: "POST", url: draft.url, timeout: "2350",
    headers: [{ id: 0, key: "Accept", value: "application/json" }],
    queries: [{ id: 0, key: "tag", value: "one" }, { id: 1, key: "tag", value: "two" }],
    auth: { type: "none", username: "", value: "" },
  });
  expect(JSON.parse(editorValues(serialized).bodyText)).toEqual(draft.config.body);
  expect(editorValues(savedDraft({ ...draft, config: { ...draft.config, body: null } })).bodyText).toBe("null");
  expect(JSON.parse(editorValues(savedDraft({ ...draft, method: "GET" })).bodyText)).toEqual(draft.config.body);
});

test("retains an API-key scheme and removes raw credentials from config, URLs, and body fields", () => {
  const saved = savedDraft({
    ...draft, url: `${draft.url}&custom=raw-api-secret#unused-secret`,
    config: {
      auth: { type: "api-key", location: "query", name: "custom", value: "raw-api-secret" },
      headers: [{ key: "Authorization", value: "Bearer raw-header-token" }, { key: "X-Other", value: "raw-header-token" }],
      queries: [{ key: "api_key", value: "raw-query-key" }, { key: "q", value: "normal" }],
      body: { user: { password: "raw-password", note: "raw-password", age: 30 } },
    },
  });
  expect(JSON.stringify(saved)).not.toMatch(/raw-|unused-secret/);
  expect(saved.config).toMatchObject({ auth: { type: "api-key", location: "query", name: "custom" }, needsSecrets: true,
    body: { user: { password: "", note: "", age: 30 } }, queries: [{ key: "api_key", value: "" }, { key: "q", value: "normal" }],
    headers: [{ key: "Authorization", value: "" }, { key: "X-Other", value: "" }],
  });
  expect(new URL(saved.url).searchParams.get("from")).toBe("url");
  expect(editorValues(saved).auth.value).toBe("");
  expect(savedDraft(saved)).toEqual(saved);
});

test.each([
  ["bearer", { type: "bearer", token: "fictional-token" }],
  ["basic", { type: "basic", username: "fictional-user", password: "fictional-pass" }],
] as const)("removes raw %s credentials and restores blank fields", (type, auth) => {
  const saved = savedDraft({ ...draft, config: { ...draft.config, auth } });
  expect(saved.config.auth).toEqual({ type });
  expect(editorValues(saved).auth).toMatchObject({ type, username: "", value: "" });
  expect(JSON.stringify(saved)).not.toContain("fictional");
});

test.each([
  [{ url: "http://username:password@localhost" }, /login credentials/],
  [{ method: "INVALID" }, /method/],
  [{ timeoutMs: 0 }, /Timeout/],
] as const)("rejects invalid request data %j", (change, message) => {
  expect(() => savedDraft({ ...draft, ...change })).toThrow(message);
});

test("stores an unsupported URL scheme as editor text", () => {
  const url = "file:///draft-fixture.json";
  expect(savedDraft({ ...draft, url }).url).toBe(url);
});

test("rejects invalid resource metadata and oversized drafts", () => {
  expect(nameOf("  Sample project ")).toBe("Sample project");
  expect(() => nameOf("  ")).toThrow(/name/);
  expect(() => descriptionOf("x".repeat(501))).toThrow(/description/);
  expect(() => idOf("bad-id")).toThrow(/ID/);
  expect(() => savedDraft({ ...draft, config: { ...draft.config, body: "x".repeat(65_535) } })).toThrow(/too large/);
});
