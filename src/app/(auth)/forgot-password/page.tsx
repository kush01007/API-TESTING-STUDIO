/** Purpose: Opens the public password recovery form. */

import { ForgotPassword } from "@/features/account/account-recovery";
import { accountEmailConfigured } from "@/services/accountToken.service";
import { workspaceEnabled } from "@/lib/env";

export default function ForgotPasswordPage() {
  return <ForgotPassword emailEnabled={workspaceEnabled() && accountEmailConfigured()} />;
}
