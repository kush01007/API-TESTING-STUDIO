/** Purpose: Loads basic account settings using the server-owned session identity. */

import { redirect } from "next/navigation";
import { AccountFrame } from "@/features/account/account-frame";
import { googleNotice } from "@/features/account/account-notices";
import { AccountSettings } from "@/features/account/account-settings";
import { currentUser } from "@/lib/auth";
import { googleSettings } from "@/lib/auth/google";
import { getAccountSettings } from "@/services/accountSettings.service";

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const user = await currentUser().catch(() => null);
  if (!user) redirect("/login");
  const account = await getAccountSettings(user.id).catch(() => null);
  if (!account) return <AccountFrame title="Account settings" description="Account details are temporarily unavailable." />;
  const { google } = await searchParams;
  return <AccountSettings account={account} googleEnabled={Boolean(googleSettings())} notice={googleNotice(google, true)} />;
}
