/**
 * Purpose: Manages the shared database client instance for server-side application persistence.
 */

import "server-only";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@/generated/prisma/client";

const cache = globalThis as typeof globalThis & { studioPrisma?: PrismaClient };
let client: PrismaClient | undefined;

export function workspaceDb(): PrismaClient {
  const existing = client ?? cache.studioPrisma;
  if (existing) return existing;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("Workspace database is unavailable.");

  client = new PrismaClient({
    adapter: new PrismaNeon({ connectionString, max: 4, connectionTimeoutMillis: 5_000 }),
  });
  // Next's development reloads reuse the pool instead of opening a new one for each module reload.
  if (process.env.NODE_ENV === "development") cache.studioPrisma = client;
  return client;
}
