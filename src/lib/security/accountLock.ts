/** Purpose: Serializes credential changes and session issuance for an individual account. */

import "server-only";
import type { Prisma } from "@/generated/prisma/client";

export async function lockAccount(tx: Prisma.TransactionClient, userId: string) {
  // Acquire the user row first in every credential-changing transaction.
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
  return rows.length === 1;
}
