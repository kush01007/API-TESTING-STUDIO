/** Purpose: Lists and revokes only sessions owned by the current account. */

import { accountInput, accountRequest, signInRequired } from "@/features/account/account-requests";
import { currentSessionToken, currentUser, revokeSession } from "@/lib/auth";
import { matchesAccount } from "@/lib/security/studioRequest";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { hashOpaqueToken } from "@/lib/security/opaqueToken";

export function GET(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    const hash = hashOpaqueToken(await currentSessionToken());
    if (!user || !hash || !matchesAccount(request, user.id)) return signInRequired();
    const scope = { userId: user.id, expiresAt: { gt: new Date() } };
    const [current, other] = await Promise.all([
      workspaceDb().session.findFirst({ where: { ...scope, tokenHash: hash }, select: { id: true, createdAt: true, expiresAt: true, userAgent: true } }),
      workspaceDb().session.findMany({ where: { ...scope, NOT: { tokenHash: hash } }, orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true, expiresAt: true, userAgent: true } }),
    ]);
    if (!current) return signInRequired();
    return jsonResponse({ sessions: [{ ...current, current: true }, ...other.map((entry) => ({ ...entry, current: false }))] });
  });
}

export function DELETE(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    const hash = hashOpaqueToken(await currentSessionToken());
    if (!user || !hash || !matchesAccount(request, user.id)) return signInRequired();
    const { id } = await accountInput(request);
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return jsonResponse({ message: "Choose a valid session." }, 400);
    const session = await workspaceDb().session.findFirst({ where: { id, userId: user.id }, select: { tokenHash: true } });
    if (!session) return jsonResponse({ message: "Session unavailable." }, 404);
    if (session.tokenHash === hash) await revokeSession();
    else await workspaceDb().session.deleteMany({ where: { id, userId: user.id } });
    return jsonResponse({ current: session.tokenHash === hash });
  });
}
