/** Purpose: Redirects signed-in users away from the account forms. */

import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { workspaceEnabled } from "@/lib/env";

export default async function AuthLayout({ children }: { children: ReactNode }) {
  if (workspaceEnabled() && await currentUser().catch(() => null)) redirect("/");
  return children;
}
