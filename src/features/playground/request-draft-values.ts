/** Purpose: Shares request-draft parsing and authentication conversion with browser and worker runtimes. */

import type { RequestAuth } from "@/engine/types/request.types";

export type AuthDraft = { username: string; value: string; type: "none" | RequestAuth["type"]; location: "header" | "query"; name: string };
export const emptyAuth: AuthDraft = { type: "none", location: "header", name: "", username: "", value: "" };

export function requestAuth(draft: AuthDraft): RequestAuth | undefined {
  switch (draft.type) {
    case "bearer": return { type: "bearer", token: draft.value };
    case "basic": return { type: "basic", username: draft.username, password: draft.value };
    case "api-key": return { type: "api-key", location: draft.location, name: draft.name, value: draft.value };
  }
}

export function parseJson(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("JSON numbers must be finite.");
    return value;
  });
}
