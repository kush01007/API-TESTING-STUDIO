/** Purpose: Checks password salt behavior and local authentication attempt limits. */

import { expect, test } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/security/password";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";

test("salts matching passphrases differently and verifies the original exactly", async () => {
  const passphrase = "  A shared example passphrase  ";
  const first = await hashPassword(passphrase);
  const second = await hashPassword(passphrase);
  expect(first).not.toBe(second);
  expect(await verifyPassword(passphrase, first)).toBe(true);
  expect(await verifyPassword(passphrase.trim(), first)).toBe(false);
  expect(await verifyPassword(passphrase, "unsupported-hash")).toBe(false);
});

test("limits concurrent hashes and per-account attempts, then releases the window", () => {
  const now = Date.now();
  const email = "rate-limit@example.test";
  const first = reserveAuthAttempt("signup", email, now);
  const second = reserveAuthAttempt("signup", email, now);
  expect(first.allowed && second.allowed).toBe(true);
  expect(reserveAuthAttempt("signup", email, now)).toEqual({ allowed: false, retryAfter: 2 });
  if (first.allowed) first.release();
  if (second.allowed) second.release();
  for (let i = 0; i < 2; i += 1) {
    const attempt = reserveAuthAttempt("signup", email, now);
    expect(attempt.allowed).toBe(true);
    if (attempt.allowed) attempt.release();
  }
  expect(reserveAuthAttempt("signup", email, now)).toEqual({ allowed: false, retryAfter: 900 });
  const later = reserveAuthAttempt("signup", email, now + 15 * 60_000);
  expect(later.allowed).toBe(true);
  if (later.allowed) later.release();
});
