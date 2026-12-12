/** Purpose: Carries an invitation across authentication using a fixed-path continuation. */

import "server-only";
import { cookies } from "next/headers";

export const invitationPath = "/invitations/accept";
const cookieName = () => process.env.NODE_ENV === "production" ? "__Host-studio-invitation" : "studio-invitation";

export async function pendingInvitation() {
  return (await cookies()).get(cookieName())?.value;
}

export async function setPendingInvitation(token: string, maxAge = 7 * 24 * 60 * 60) {
  (await cookies()).set(cookieName(), token, {
    secure: process.env.NODE_ENV === "production", httpOnly: true, sameSite: "lax", path: "/", maxAge,
  });
}
