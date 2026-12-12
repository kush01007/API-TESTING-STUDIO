/** Purpose: Verifies clipboard feedback timing, tooltip positioning and workspace scope restoration. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { COPY_FEEDBACK_MS, createClipboardFeedback } from "@/features/playground/clipboard-feedback";
import { tooltipPosition } from "@/features/playground/workspace-tooltip";
import { workspaceLocation, workspaceSection } from "@/features/workspace/workspace-location";

afterEach(() => vi.useRealTimers());

describe("clipboard feedback", () => {
  it("waits for success and expires from the most recent copy", async () => {
    vi.useFakeTimers();
    let complete!: () => void;
    const publish = vi.fn();
    const write = vi.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve; })).mockResolvedValue(undefined);
    const feedback = createClipboardFeedback(write, publish);
    const pending = feedback.copy("first");
    expect(publish).not.toHaveBeenCalled();
    complete();
    await pending;
    expect(publish).toHaveBeenLastCalledWith({ text: "first", copied: true });
    vi.advanceTimersByTime(1000);
    await feedback.copy("second");
    vi.advanceTimersByTime(COPY_FEEDBACK_MS - 1);
    expect(publish).toHaveBeenLastCalledWith({ text: "second", copied: true });
    vi.advanceTimersByTime(1);
    expect(publish).toHaveBeenLastCalledWith(null);
  });

  it("reports failures independently and ignores a write that finishes after cleanup", async () => {
    vi.useFakeTimers();
    let complete!: () => void;
    const publish = vi.fn();
    const failure = vi.fn();
    const first = createClipboardFeedback(() => new Promise<void>((resolve) => { complete = resolve; }), publish);
    const second = createClipboardFeedback(() => Promise.reject(new Error("permission denied")), failure);
    const pending = first.copy("first");
    await second.copy("second");
    expect(failure).toHaveBeenLastCalledWith({ text: "second", copied: false });
    first.cancel();
    complete();
    await pending;
    vi.advanceTimersByTime(COPY_FEEDBACK_MS);
    expect(publish).not.toHaveBeenCalled();
    expect(failure).toHaveBeenLastCalledWith(null);
  });
});

it("keeps tooltips inside narrow viewports and flips them above controls near the bottom", () => {
  const anchor = { left: 288, width: 32, top: 504, bottom: 536 } as DOMRect;
  expect(tooltipPosition(anchor, 140, 30, 320, 540)).toEqual({ left: 172, top: 467 });
});

it("restores recognized views and clears stale project scope on workspace changes", () => {
  const location = workspaceLocation(new URL("http://localhost/?keep=yes#old"), "team", "project", "environments");
  expect([...location.searchParams]).toEqual([["keep", "yes"], ["workspace", "team"], ["project", "project"], ["view", "environments"]]);
  expect(workspaceSection(location.searchParams.get("view"))).toBe("environments");
  expect(workspaceLocation(location, undefined, undefined, "projects").search).toBe("?keep=yes&view=projects");
  expect(workspaceSection(["request", "openapi"])).toBe("projects");
  expect(location.hash).toBe("");
});
