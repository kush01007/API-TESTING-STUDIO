/** Purpose: Opens an invitation review page without consuming the invitation link. */

import type { Metadata } from "next";
import { isWorkbenchReturn } from "@/features/account/workbench-return";
import { AccountFrame } from "@/features/account/account-frame";
import { WorkspaceInvitationReview } from "@/features/workspace/invitation-review";
import { currentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Workspace invitation · API Testing Studio", referrer: "no-referrer" };

export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ return?: string }> }) {
  const user = await currentUser().catch(() => null);
  const workbench = isWorkbenchReturn((await searchParams).return, process.env.NODE_ENV === "development");
  return <AccountFrame title="Workspace invitation"><WorkspaceInvitationReview signedIn={Boolean(user)} verified={Boolean(user?.emailVerified)} workbench={workbench} /></AccountFrame>;
}
