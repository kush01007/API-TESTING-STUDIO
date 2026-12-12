/** Purpose: Signs in to the studio with email and password. */

import { authenticate } from "@/features/account/account-route";

export function POST(request: Request) {
  return authenticate(request, "login");
}
