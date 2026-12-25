/** Purpose: Opens the authenticated Workbench as the primary application. */

import type { Metadata } from "next";
import { googleNotice } from "@/features/account/account-notices";
import { googleSettings } from "@/lib/auth/google";
import { getAccountSettings } from "@/services/accountSettings.service";
import { externalConfiguration } from "@/lib/security/outbound-config";
import { Workbench } from "@/features/workbench/workbench";
import { workspaceEntry, type WorkspaceSearchParams } from "@/features/workspace/workspace-entry";

export const metadata: Metadata = { title: "API Testing Studio" };

export default async function Home({ searchParams }: { searchParams: Promise<WorkspaceSearchParams> }) {
  const entry = await workspaceEntry(searchParams);
  const [params, account] = await Promise.all([searchParams, getAccountSettings(entry.user.id).catch(() => null)]);
  const section = params.view === "account" ? "account"
    : !entry.initialError && (params.view === "assertions" || params.view === "settings" || params.view === "history" || params.view === "analytics" || params.view === "schedules" || params.view === "monitoring" || params.view === "notifications") ? params.view : entry.initialSection;
  const external = externalConfiguration();
  const uuid = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value : undefined;
  const initialRun = section === "history" && uuid(params.run) || undefined;
  const ciDefinition = uuid(params.ciDefinition);
  const ciProject = uuid(params.project);
  const kind = params.ciKind;
  const ciSetup = section === "settings" && ciDefinition && ciProject && (kind === "suite" || kind === "workflow" || kind === "regression")
    ? { kind, project: ciProject, definition: ciDefinition } as const : undefined;
  const externalWorkspaces = entry.initialWorkspaces.filter(({ id }) => external?.workspaces.has(id.toLowerCase())).map(({ id }) => id);
  return <Workbench {...entry} initialSection={section} initialRun={initialRun} ciSetup={ciSetup}
    externalWorkspaces={externalWorkspaces} publicExternalExecution={external?.policy === "public"} redirectLimit={external?.limits.REDIRECTS ?? 0}
    account={account} googleEnabled={Boolean(googleSettings())} notice={googleNotice(typeof params.google === "string" ? params.google : undefined, true)} />;
}
