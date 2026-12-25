/** Purpose: Saves interactive credentials in the platform credential store, with no plaintext fallback. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const stateDirectory = join(homedir(), ".api-testing-studio");
const service = "api-testing-studio-cli";
const idFor = (server: string, profile: string) => createHash("sha256").update(server + "\n" + profile).digest("hex");

function command(file: string, args: string[], input?: string) {
  const result = spawnSync(file, args, { input, encoding: "utf8", windowsHide: true, timeout: 10_000 });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export async function credential(server: string, profile: string, operation: "read" | "store" | "delete", token?: string) {
  const account = idFor(server, profile);
  if (process.platform === "darwin") {
    if (operation === "read") return command("security", ["find-generic-password", "-s", service, "-a", account, "-w"]);
    if (operation === "delete") return command("security", ["delete-generic-password", "-s", service, "-a", account]);
    // Values are constrained to the generation alphabet, and reach the keychain via stdin.
    return command("security", ["-i"], `add-generic-password -U -s ${service} -a ${account} -w ${token}\n`);
  }
  if (process.platform === "linux") {
    if (operation === "read") return command("secret-tool", ["lookup", "service", service, "account", account]);
    if (operation === "delete") return command("secret-tool", ["clear", "service", service, "account", account]);
    return command("secret-tool", ["store", "--label=API Testing Studio", "service", service, "account", account], token);
  }
  if (process.platform !== "win32") return undefined;
  const file = join(stateDirectory, account + ".dpapi");
  if (operation === "delete") { await rm(file, { force: true }); return ""; }
  if (operation === "read") {
    const encrypted = await readFile(file, "utf8").catch(() => undefined);
    if (!encrypted) return undefined;
    return command("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$s = [Console]::In.ReadToEnd() | ConvertTo-SecureString; [Net.NetworkCredential]::new('', $s).Password"], encrypted);
  }
  const encrypted = command("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "[Console]::In.ReadToEnd() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString"], token);
  if (encrypted === undefined) return undefined;
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  await writeFile(file, encrypted, { mode: 0o600 });
  return "";
}
