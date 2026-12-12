/** Purpose: Registers a platform account and starts a session. */

import { authenticate } from "@/features/account/account-route";

export function POST(request: Request) {
  return authenticate(request, "signup");
}
