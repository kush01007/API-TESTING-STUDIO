/** Purpose: Defines independent body drafts and file placeholders for Workbench requests. */

import type { FormField, Upload } from "@/engine/types/request.types";

export const bodyModes = [
  { value: "none", label: "None" }, { value: "json", label: "JSON" }, { value: "text", label: "Raw text" },
  { value: "xml", label: "XML" }, { value: "html", label: "HTML" }, { value: "form", label: "x-www-form-urlencoded" },
  { value: "multipart", label: "Multipart form-data" }, { value: "binary", label: "Binary file" },
] as const;
export type BodyMode = (typeof bodyModes)[number]["value"];
export type FileSelection = { file?: Upload; selection?: string };
export type DraftFormField = FormField & { enabled?: boolean };
export type AdvancedDraft = {
  mode?: BodyMode;
  text?: Partial<Record<"text" | "xml" | "html", string>>;
  path?: FormField[];
  cookies?: DraftFormField[];
  form?: DraftFormField[];
  multipart?: (DraftFormField | (FileSelection & { key: string; enabled?: boolean }))[];
  binary?: FileSelection;
};

export function filePlaceholders(advanced: AdvancedDraft) {
  return {
    ...advanced, ...(advanced.binary && { binary: {} }),
    ...(advanced.multipart && { multipart: advanced.multipart.map((part) => "value" in part ? part : { key: part.key, enabled: part.enabled }) }),
  };
}
