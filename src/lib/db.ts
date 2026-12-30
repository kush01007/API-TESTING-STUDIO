/**
 * Purpose: Manages the shared database client instance for server-side application persistence.
 */

import "server-only";
import { PrismaNeon } from "@prisma/adapter-neon";
import { observe } from "./operations";
import { Prisma, PrismaClient } from "@/generated/prisma/client";

const cache = globalThis as typeof globalThis & { studioPrisma?: PrismaClient; studioPrismaSchema?: string };
// Reuse a development pool only when it belongs to the currently generated schema.
const schema = JSON.stringify(Object.entries(Prisma).filter(([name]) => name.endsWith("ScalarFieldEnum")));
let client: PrismaClient | undefined;

export function workspaceDb(): PrismaClient {
  const existing = client ?? (cache.studioPrismaSchema === schema ? cache.studioPrisma : undefined);
  if (existing) return existing;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("Workspace database is unavailable.");

  const created = new PrismaClient({
    log: [{ emit: "event", level: "query" }],
    adapter: new PrismaNeon({ connectionString, max: 4, connectionTimeoutMillis: 5_000 }),
  });
  created.$on("query", (event) => observe("database", event.duration));
  client = created;
  // Next's development reloads reuse the pool instead of opening a new one for each module reload.
  if (process.env.NODE_ENV === "development") {
    cache.studioPrisma = client;
    cache.studioPrismaSchema = schema;
  }
  return client;
}
