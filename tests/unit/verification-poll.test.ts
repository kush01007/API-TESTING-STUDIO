/** Purpose: Checks sequential session polling, redirects and cleanup without a browser dependency. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { watchEmailVerification } from "@/features/account/verification-poll";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test("waits at least four seconds between checks and stops when the address is verified", async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ user: { emailVerified: false } }))
    .mockResolvedValueOnce(Response.json({ user: { emailVerified: true } }));
  const navigate = vi.fn();
  const stop = watchEmailVerification(navigate, request);

  await vi.advanceTimersByTimeAsync(3_999);
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/auth/session",
    expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }));
  expect(navigate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(navigate).toHaveBeenCalledExactlyOnceWith("/");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledTimes(2);
  stop();
});

test("a rejected session opens login and stops polling", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status: 401 }));
  const navigate = vi.fn();
  const stop = watchEmailVerification(navigate, request);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(navigate).toHaveBeenCalledExactlyOnceWith("/login");
  expect(request).toHaveBeenCalledTimes(1);
  stop();
});

test("awaits a slow response and aborts in flight when the page leaves", async () => {
  let complete: (response: Response) => void = () => {};
  const request = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
  const navigate = vi.fn();
  const stop = watchEmailVerification(navigate, request);
  await vi.advanceTimersByTimeAsync(12_000);
  expect(request).toHaveBeenCalledTimes(1);
  const signal = request.mock.calls[0][1]?.signal;
  stop();
  expect(signal?.aborted).toBe(true);
  complete(Response.json({ user: { emailVerified: true } }));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(request).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
});
