/** Purpose: Checks monitoring health transitions and availability without contacting any endpoint. */

import { expect, test } from "vitest";
import { availability, classifyCheck, healthTransition, inMaintenance, monitorState } from "@/services/monitor-health";

const initial = { state: "UNKNOWN", failures: 0, recoveries: 0, firstFailureAt: null as Date | null,
  lastObservedAt: null as Date | null, failureLimit: 2, recoveryLimit: 2 };
const now = new Date("2026-12-25T01:00:00.000Z");

test("opens one incident after consecutive failures and recovers only after consecutive healthy checks", () => {
  const first = healthTransition(initial, "FAIL", now, false);
  expect(first).toMatchObject({ next: { state: "DEGRADED", failures: 1, firstFailureAt: now }, event: null });
  const down = healthTransition({ ...initial, ...first.next }, "FAIL", new Date(+now + 60_000), false);
  expect(down).toMatchObject({ next: { state: "DOWN", failures: 2, firstFailureAt: now }, event: "OPENED" });
  const more = healthTransition({ ...initial, ...down.next }, "FAIL", now, true);
  expect(more.event).toBeNull();
  const one = healthTransition({ ...initial, ...more.next }, "PASS", now, true);
  expect(one).toMatchObject({ next: { state: "DOWN", recoveries: 1 }, event: null });
  const slow = healthTransition({ ...initial, ...one.next }, "SLOW", now, true);
  expect(slow).toMatchObject({ next: { state: "DOWN", recoveries: 0 }, event: null });
  expect(healthTransition({ ...initial, ...one.next }, "PASS", now, true)).toMatchObject({ next: { state: "OPERATIONAL" }, event: "RECOVERED" });
});

test("maintenance, cancellation and missing evidence leave availability unknown without opening or resolving incidents", () => {
  const window = { maintenanceFrom: new Date(+now - 1000), maintenanceTo: new Date(+now + 1000) };
  const schedule = { paused: false, intervalMinutes: 5 };
  expect(inMaintenance(window, now)).toBe(true);
  expect(monitorState({ ...initial, ...window }, schedule, null, now)).toBe("MAINTENANCE");
  expect(monitorState({ ...initial, ...window }, { ...schedule, paused: true }, null, now)).toBe("PAUSED");
  expect(monitorState({ ...initial, ...window, state: "OPERATIONAL", lastObservedAt: now }, schedule, "PASS", new Date(+now + 660_000))).toBe("UNKNOWN");
  expect(monitorState({ ...initial, ...window, state: "DOWN", lastObservedAt: now }, schedule, "UNKNOWN", new Date(+now + 2000))).toBe("UNKNOWN");
  for (const outcome of ["UNKNOWN", "CANCELLED", "MAINTENANCE"] as const) {
    expect(healthTransition({ ...initial, failures: 1, recoveries: 1 }, outcome, now, true)).toEqual({
      next: { failures: 0, recoveries: 0, firstFailureAt: null }, event: null,
    });
  }
  expect(availability(0, 0)).toBeNull();
  expect(availability(0, 2)).toBe(0);
  expect(availability(3, 1)).toBe(75);
});

test("treats endpoint status and assertion failures as failures, slow HTTP as available and quota or DNS problems as unknown", () => {
  const response = { kind: "response" as const, statusCode: 200, headers: [], body: null, durationMs: 150 };
  const config = { statuses: [200, 204], assertionsPassed: true, latencyMs: 100, admitted: true };
  expect(classifyCheck(response, config)).toMatchObject({ outcome: "SLOW", responseMs: 150, httpStatus: 200 });
  expect(classifyCheck({ ...response, statusCode: 503 }, config)).toMatchObject({ outcome: "FAIL", httpStatus: 503 });
  expect(classifyCheck(response, { ...config, assertionsPassed: false })).toMatchObject({ outcome: "FAIL" });
  expect(classifyCheck({ kind: "timeout", durationMs: 101, message: "Internal" }, { ...config, admitted: false }).outcome).toBe("UNKNOWN");
  expect(classifyCheck({ kind: "timeout", durationMs: 101, message: "Internal" }, config).outcome).toBe("FAIL");
  for (const failure of ["rate-limit", "dns-failure", "blocked-destination", "unavailable", "connection-failure"] as const) {
    expect(classifyCheck({ kind: "network-error", failure, message: "Private fixture detail", durationMs: 10 }, config)).toMatchObject({ outcome: "UNKNOWN" });
  }
});
