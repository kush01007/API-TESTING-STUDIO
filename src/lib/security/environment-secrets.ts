/** Purpose: Encrypts persisted environment secrets with authenticated encryption and row-bound data. */

import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type EncryptedSecret = { iv: string; tag: string; data: string };
export class EnvironmentSecretError extends Error {}

function encryptionKey() {
  const source = process.env.STUDIO_ENVIRONMENT_KEY?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(source)) {
    throw new EnvironmentSecretError("Configure STUDIO_ENVIRONMENT_KEY with a base64-encoded 32-byte key before using environment secrets.");
  }
  const key = Buffer.from(source, "base64");
  if (key.length !== 32 || key.toString("base64") !== source) throw new EnvironmentSecretError("STUDIO_ENVIRONMENT_KEY has an invalid format.");
  return key;
}

export function environmentSecretStorageAvailable() {
  try {
    encryptionKey();
    return true;
  } catch (error) {
    if (error instanceof EnvironmentSecretError) return false;
    throw error;
  }
}

export function encryptEnvironmentSecret(value: string, environmentId: string, variableId: string): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([environmentId, variableId])));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function decryptEnvironmentSecret(value: EncryptedSecret, environmentId: string, variableId: string): string {
  const key = encryptionKey();
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(JSON.stringify([environmentId, variableId])));
    decipher.setAuthTag(Buffer.from(value.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new EnvironmentSecretError("An environment secret could not be decrypted with the configured key.");
  }
}
