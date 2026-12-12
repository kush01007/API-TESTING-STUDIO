/** Purpose: Defines browser-safe project environments and the scope sent with a playground run. */

import { isVariableName } from "@/engine/chaining/variableExtractor";
import type { VariableBindings } from "@/engine/chaining/variableResolver";
import { idOf, object, WorkspaceInputError } from "./workspace-data";

export const MAX_ENVIRONMENT_VARIABLES = 50;
export const MAX_VARIABLE_LENGTH = 2048;
export const projectHeader = "x-studio-project";
export const environmentHeader = "x-studio-environment";
export const environmentRevisionHeader = "x-studio-environment-revision";

export type EnvironmentScope = { projectId: string; environmentId: string; revision?: string };
export type EnvironmentSummary = { id: string; name: string; updatedAt: string };
type Entry = { id: string; name: string; enabled: boolean };
export type EnvironmentVariable = Entry & ({ type: "text"; value: string } | { type: "secret"; configured: boolean });
export type EnvironmentDetails = EnvironmentSummary & { variables: EnvironmentVariable[] };
export type EnvironmentList = { environments: EnvironmentSummary[]; activeId: string | null };
export type VariableInput = Omit<Entry, "id"> & { id?: string; type: EnvironmentVariable["type"]; value?: string };

export function validateEnvironmentVariables(input: unknown): VariableInput[] {
  if (!Array.isArray(input) || input.length > MAX_ENVIRONMENT_VARIABLES) throw new WorkspaceInputError(`Use at most ${MAX_ENVIRONMENT_VARIABLES} variables.`);
  const names = new Set<string>();
  const ids = new Set<string>();
  return input.map((row) => {
    const { id, name, type, value, enabled } = object(row);
    if (typeof name !== "string" || !isVariableName(name)) {
      throw new WorkspaceInputError("Start each variable name with a letter or underscore and use only letters, numbers or underscores. Use at most 64 characters.");
    }
    if (names.has(name)) throw new WorkspaceInputError(`Variable ${name} is listed more than once.`);
    names.add(name);
    const rowId = id === undefined ? undefined : idOf(id);
    if (rowId && ids.has(rowId)) throw new WorkspaceInputError("Use each variable ID only once.");
    if (rowId) ids.add(rowId);
    if ((type !== "text" && type !== "secret") || typeof enabled !== "boolean") throw new WorkspaceInputError("Choose Text or Secret and set whether each variable is enabled.");
    if (!(type === "secret" && value === undefined) && (typeof value !== "string" || value.length > MAX_VARIABLE_LENGTH || (type === "secret" && !value.length))) {
      throw new WorkspaceInputError(`Supply a value of at most ${MAX_VARIABLE_LENGTH} characters. Secret replacements must be non-empty.`);
    }
    if (type === "text" && typeof value === "string" && value.includes("{{")) throw new WorkspaceInputError("Text variable values cannot contain variable references.");
    return { id: rowId, name, type, enabled, value: value as string | undefined };
  });
}

export function publicEnvironmentBindings(variables: readonly EnvironmentVariable[]): VariableBindings {
  const values = new Map<string, string>();
  const disabled = new Set<string>();
  const secrets = new Set<string>();
  const unconfigured = new Set<string>();
  for (const row of variables) {
    if (!row.enabled) disabled.add(row.name);
    if (row.type === "secret") {
      secrets.add(row.name);
      if (!row.configured) unconfigured.add(row.name);
    } else if (row.enabled) values.set(row.name, row.value);
  }
  return { values, disabled, secrets, unconfigured };
}
