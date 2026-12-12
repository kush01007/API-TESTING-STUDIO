/** Purpose: Tracks a clipboard write and expires its status without sharing timers between buttons. */

export const COPY_FEEDBACK_MS = 1750;
export type ClipboardFeedback = { text: string; copied: boolean } | null;

export function createClipboardFeedback(write: (text: string) => Promise<void>, publish: (state: ClipboardFeedback) => void) {
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    revision++;
    clearTimeout(timer);
  }

  return { cancel, async copy(text: string) {
    cancel();
    const current = revision;
    let copied = false;
    try { await write(text); copied = true; }
    catch { /* A denied or unavailable clipboard is reported through the same control. */ }
    if (current !== revision) return;
    publish({ text, copied });
    timer = setTimeout(() => publish(null), COPY_FEEDBACK_MS);
  } };
}
