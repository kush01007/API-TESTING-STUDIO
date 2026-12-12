/** Purpose: Opens the authenticated workbench for development review. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { googleNotice } from "@/features/account/account-notices";
import { googleSettings } from "@/lib/auth/google";
import { getAccountSettings } from "@/services/accountSettings.service";
import { Workbench } from "@/features/workbench/workbench";
import { workspaceEntry, type WorkspaceSearchParams } from "@/features/workspace/workspace-entry";

export const metadata: Metadata = { title: "Workbench · API Testing Studio", robots: { index: false, follow: false } };

export default async function WorkbenchPage({ searchParams }: { searchParams: Promise<WorkspaceSearchParams> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const entry = await workspaceEntry(searchParams, true);
  const [params, account] = await Promise.all([searchParams, getAccountSettings(entry.user.id).catch(() => null)]);
  return <Workbench {...entry} initialSection={params.view === "account" ? "account" : entry.initialSection}
    account={account} googleEnabled={Boolean(googleSettings())} notice={googleNotice(typeof params.google === "string" ? params.google : undefined, true)} />;
}
