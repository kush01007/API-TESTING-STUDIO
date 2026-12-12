/** Purpose: Provides the platform login page. */

import { isWorkbenchReturn } from "@/features/account/workbench-return";
import { AccountForm } from "@/features/account/account-form";
import { googleNotice } from "@/features/account/account-notices";
import { googleSettings } from "@/lib/auth/google";
import { workspaceEnabled } from "@/lib/env";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ google?: string; password?: string; return?: string }> }) {
  const { google, password, return: destination } = await searchParams;
  const notice = googleNotice(google) || (password === "reset" ? "Password reset. Sign in with your new password."
    : password === "changed" ? "Password changed. Sign in with your new password." : "");
  return <AccountForm workbench={isWorkbenchReturn(destination, process.env.NODE_ENV === "development")} configured={workspaceEnabled() && Boolean(process.env.DATABASE_URL?.trim())}
    googleEnabled={Boolean(googleSettings())} notice={notice} />;
}
