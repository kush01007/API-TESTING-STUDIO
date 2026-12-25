/**
 * Purpose: Applies request rate limiting to protect backend endpoints and hosted test execution.
 */

const WINDOW_MS = 15 * 60_000;
const limits = { signup: 4, login: 8, forgot: 4, resend: 4, verify: 12, reset: 8, change: 6, google: 24, link: 6, correction: 4, invite: 8, acceptInvite: 12 } as const;
const passwordActions = new Set(["signup", "login", "verify", "reset", "change", "link", "correction"]);
type Action = keyof typeof limits;
type Window = { expires: number; total: number; accounts: Map<string, number>; active: number };
// Preserve local counters across Next.js development reloads. A distributed deployment needs a shared limiter.
const state = globalThis as typeof globalThis & { studioAuthLimit?: Window };

const importState = globalThis as typeof globalThis & { studioImportLimit?: { expires: number; users: Map<string, number> } };

export function reserveImportAttempt(userId: string, now = Date.now()) {
  const previous = importState.studioImportLimit;
  const window = previous && previous.expires > now ? previous
    : (importState.studioImportLimit = { expires: now + 60_000, users: new Map() });
  const count = window.users.get(userId) ?? 0;
  if (count >= 30 || (!count && window.users.size >= 2000)) return { allowed: false, retryAfter: Math.ceil((window.expires - now) / 1000) };
  window.users.set(userId, count + 1);
  return { allowed: true, retryAfter: 0 };
}

export function reserveAuthAttempt(action: Action, email: string, now = Date.now()) {
  const previous = state.studioAuthLimit;
  const window = previous && previous.expires > now
    ? previous
    : (state.studioAuthLimit = { expires: now + WINDOW_MS, total: 0, accounts: new Map(), active: previous?.active ?? 0 });
  const key = `${action}:${email}`;
  const count = window.accounts.get(key) ?? 0;
  const hashesPassword = passwordActions.has(action);
  if (hashesPassword && window.active >= 2) return { allowed: false as const, retryAfter: 2 };
  if (window.total >= 60 || count >= limits[action]) {
    return { allowed: false as const, retryAfter: Math.ceil((window.expires - now) / 1000) };
  }
  window.total += 1;
  if (hashesPassword) window.active += 1;
  window.accounts.set(key, count + 1);
  return {
    allowed: true as const,
    release() { if (hashesPassword && state.studioAuthLimit) state.studioAuthLimit.active -= 1; },
  };
}
