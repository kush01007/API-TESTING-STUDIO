/** Purpose: Provides the platform signup page. */

import { isWorkbenchReturn } from "@/features/account/workbench-return";
import { AccountForm } from "@/features/account/account-form";
import { googleSettings } from "@/lib/auth/google";
import { workspaceEnabled } from "@/lib/env";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ return?: string }> }) {
  const workbench = isWorkbenchReturn((await searchParams).return, process.env.NODE_ENV === "development");
  return <AccountForm signup workbench={workbench} configured={workspaceEnabled() && Boolean(process.env.DATABASE_URL?.trim())}
    googleEnabled={Boolean(googleSettings())} />;
}
