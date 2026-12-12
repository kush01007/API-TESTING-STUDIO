/** Purpose: Opens a password reset link with a restricted referrer policy. */

import type { Metadata } from "next";
import { ResetPassword } from "@/features/account/account-recovery";

export const metadata: Metadata = { title: "Reset password · API Testing Studio", referrer: "no-referrer" };

export default function ResetPasswordPage() {
  return <ResetPassword />;
}
