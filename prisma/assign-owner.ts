/** Purpose: Previews or explicitly assigns selected ownerless development projects to one account. */

import "dotenv/config";
import { parseArgs } from "node:util";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

async function assign() {
  const { values } = parseArgs({
    options: { user: { type: "string" }, project: { type: "string", multiple: true }, apply: { type: "boolean" } },
  });
  if (process.env.NODE_ENV !== "development" || process.env.WORKSPACE_PERSISTENCE_ENABLED !== "true" ||
      !process.env.DIRECT_URL?.trim()) {
    console.error("Set NODE_ENV=development, enable workspace persistence, and configure the designated development DIRECT_URL.");
    process.exitCode = 1;
    return;
  }
  const ownerId = values.user;
  const ids = [...new Set(values.project ?? [])];
  if (!ownerId || !uuid.test(ownerId) || ids.some((id) => !uuid.test(id)) || (values.apply && !ids.length)) {
    console.error("Use --user USER_ID and optionally --project PROJECT_ID. Applying requires --apply and at least one explicit project ID.");
    process.exitCode = 1;
    return;
  }

  const db = new PrismaClient({ adapter: new PrismaNeon({ connectionString: process.env.DIRECT_URL, connectionTimeoutMillis: 5_000 }) });
  try {
    const owner = await db.user.findUnique({
      where: { id: ownerId, OR: [{ passwordHash: { not: null } }, { googleSubject: { not: null } }] }, select: { id: true },
    });
    if (!owner) { console.error("The selected account cannot sign in or does not exist."); process.exitCode = 1; return; }
    const membership = await db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: ownerId, userId: ownerId }, role: "OWNER", workspace: { type: "PERSONAL" } },
      select: { workspaceId: true },
    });
    if (!membership) { console.error("The account has no personal workspace. Apply the workspace migrations first."); process.exitCode = 1; return; }
    const where = { workspaceId: null, ...(ids.length ? { id: { in: ids } } : {}) };
    if (!values.apply) {
      const projects = await db.project.findMany({ where, select: { id: true }, orderBy: { id: "asc" } });
      console.log(`Preview for account ${owner.id}. Ownerless projects found: ${projects.length}.`);
      for (const project of projects) console.log(project.id);
      if (ids.length && projects.length !== ids.length) process.exitCode = 1;
      return;
    }
    const count = await db.$transaction(async (tx) => {
      const result = await tx.project.updateMany({ where, data: { workspaceId: membership.workspaceId } });
      if (result.count !== ids.length) throw new Error("A selected project is missing or already owned.");
      return result.count;
    });
    console.log(`Assigned ${count} project(s) to account ${owner.id}.`);
  } finally {
    await db.$disconnect();
  }
}

void assign().catch(() => {
  console.error("Ownership assignment failed. Check the development connection and confirm the selected projects are still ownerless.");
  process.exitCode = 1;
});
