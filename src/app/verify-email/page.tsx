/** Purpose: Displays pending verification and lets a recipient confirm an email link. */

import type { Metadata } from "next";
import { isWorkbenchReturn } from "@/features/account/workbench-return";
import { VerifyEmail } from "@/features/account/account-verification";
import { currentUser } from "@/lib/auth";
import { accountEmailConfigured, getVerificationOptions } from "@/services/accountToken.service";

export const metadata: Metadata = { title: "Verify email · API Testing Studio", referrer: "no-referrer" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ return?: string }> }) {
  const user = await currentUser().catch(() => null);
  const defaults = { canCorrectEmail: false, cooldownSeconds: 0 };
  const options = user && !user.emailVerified ? await getVerificationOptions(user.id).catch(() => defaults) : defaults;
  const workbench = isWorkbenchReturn((await searchParams).return, process.env.NODE_ENV === "development");
  return <VerifyEmail workbench={workbench} user={user && { email: user.email, emailVerified: user.emailVerified, ...options }} emailEnabled={accountEmailConfigured()} />;
}
