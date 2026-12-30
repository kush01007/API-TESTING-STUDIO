/** Purpose: Manages private device registrations and explicit account approval. */
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { idOf, nameOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";
import { environmentSecretStorageAvailable } from "@/lib/security/environment-secrets";
import { agentVersion, heartbeatMs } from "@/engine/local/protocol";
import { workspaceNotFound } from "@/services/workspace-access";

export async function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, { userId }) => {
    const now = new Date();
    const devices = await tx.localDevice.findMany({ where: { userId }, orderBy: { createdAt: "desc" },
      select: { id: true, name: true, platform: true, version: true, lastSeen: true, expiresAt: true, permissions: true, session: true } });
    const pending = await tx.localPairing.findMany({ where: { userId, expiresAt: { gt: now }, proof: { not: null } },
      select: { id: true, name: true, version: true, platform: true, proof: true, replacesId: true } });
    return { available: environmentSecretStorageAvailable(), pending, devices: devices.map(({ session, ...device }) => ({
      ...device, status: device.expiresAt <= now ? "Expired" : device.version !== agentVersion ? "Outdated" :
        session && device.lastSeen && +now - +device.lastSeen < heartbeatMs ? "Connected" : "Disconnected",
    })) };
  });
}

export async function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, { userId }, input) => {
    const now = new Date();
    const action = input.action;
    if (action === "pair") {
      if (!environmentSecretStorageAvailable()) throw new WorkspaceInputError("Local Agents need encrypted workspace storage.");
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      await tx.localPairing.deleteMany({ where: { userId, expiresAt: { lte: now } } });
      const replacesId = input.id ? idOf(input.id) : null;
      if (replacesId && !await tx.localDevice.findFirst({ where: { id: replacesId, userId } })) throw workspaceNotFound();
      if (await tx.localPairing.count({ where: { userId } }) >= 4) throw new WorkspaceInputError("Cancel a pending pairing first.");
      const code = newOpaqueToken();
      const expiresAt = new Date(+now + 300_000);
      const id = randomUUID();
      await tx.localPairing.create({ data: { id, userId, replacesId, expiresAt, digest: hashOpaqueToken(code)! } });
      return { code, id, expiresAt };
    }
    const id = idOf(input.id);
    if (action === "cancel") {
      await tx.localPairing.deleteMany({ where: { id, userId } });
      return { ok: true };
    }
    if (action === "approve") {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const pair = await tx.localPairing.findFirst({ where: { id, userId, expiresAt: { gt: now } } });
      if (!pair?.proof || pair.proof !== input.proof || !pair.credential || !pair.name || !pair.platform || pair.version !== agentVersion)
        throw new WorkspaceInputError("Pairing expired or the verification code did not match.");
      const deviceId = pair.replacesId ?? id;
      if (!pair.replacesId && await tx.localDevice.count({ where: { userId } }) >= 20) throw new WorkspaceInputError("Revoke a device before adding another.");
      const data = { name: pair.name, platform: pair.platform, version: pair.version, digest: pair.proof,
        credential: pair.credential as Prisma.InputJsonValue, expiresAt: new Date(+now + 30 * 86400_000) };
      await tx.localPairing.delete({ where: { id, userId } });
      if (pair.replacesId) {
        await tx.localDevice.update({ where: { id: deviceId, userId }, data: { ...data, session: null, lastSeen: null, permissions: Prisma.DbNull } });
        await tx.localJob.deleteMany({ where: { deviceId } });
      } else await tx.localDevice.create({ data: { id, userId, ...data } });
      return { id: deviceId };
    }
    const where = { id, userId };
    if (action === "rename") await tx.localDevice.update({ where, data: { name: nameOf(input.name) } });
    else if (action === "disconnect") {
      await tx.localDevice.update({ where, data: { session: null } });
      await tx.localJob.deleteMany({ where: { deviceId: id } });
    } else if (action === "revoke") {
      await tx.localDevice.delete({ where });
      await tx.localPairing.deleteMany({ where: { userId, replacesId: id } });
    } else throw new WorkspaceInputError("Select a device action.");
    return { ok: true };
  });
}
