/** Purpose: Opens a dedicated, non-consuming verification confirmation screen. */

import type { Metadata } from "next";
import { VerificationConfirmation } from "@/features/account/account-verification";
import { currentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Confirm email · API Testing Studio", referrer: "no-referrer" };

export default async function VerifyEmailConfirmationPage() {
  const user = await currentUser().catch(() => null);
  return <VerificationConfirmation signedIn={Boolean(user)} />;
}
