/** Purpose: Opens the authenticated Workbench as the primary application. */

import type { Metadata } from "next";
import { googleNotice } from "@/features/account/account-notices";
import { googleSettings } from "@/lib/auth/google";
import { getAccountSettings } from "@/services/accountSettings.service";
import { Workbench } from "@/features/workbench/workbench";
import { workspaceEntry, type WorkspaceSearchParams } from "@/features/workspace/workspace-entry";

export const metadata: Metadata = { title: "API Testing Studio" };

export default async function Home({ searchParams }: { searchParams: Promise<WorkspaceSearchParams> }) {
  const entry = await workspaceEntry(searchParams);
  const [params, account] = await Promise.all([searchParams, getAccountSettings(entry.user.id).catch(() => null)]);
  const section = params.view === "account" ? "account" : params.view === "settings" && !entry.initialError ? "settings" : entry.initialSection;
  return <Workbench {...entry} initialSection={section}
    account={account} googleEnabled={Boolean(googleSettings())} notice={googleNotice(typeof params.google === "string" ? params.google : undefined, true)} />;
}
