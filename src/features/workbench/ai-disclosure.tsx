/** Purpose: Collects project-specific consent for each kind of external AI processing. */

import { useState, useSyncExternalStore } from "react";
import { Button, Notice } from "@/features/playground/workspace-controls";
import { Dialog } from "./controls";

export type Sharing = { policy: string; available: boolean; privacyBlock: string | null; provider: string; zeroRetention: boolean };
const approvals = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSharing(settings: Sharing | undefined, scope: string) {
  const [review, setReview] = useState<string>();
  const token = settings?.policy + ":" + scope;
  const approved = useSyncExternalStore(subscribe, () => approvals.has(token), () => false);
  const consent = settings?.available && approved ? token : undefined;
  const provider = settings?.provider === "sandbase" ? "SandBase" : "OpenRouter";
  const description = scope === "chat" ? "Your message and recent conversation"
    : scope === "chat:context" ? "Your message, recent conversation and selected attachments"
      : "Your selected source, test categories and instructions";
  const disclosure = !settings ? null : !settings.available
    ? <Notice>{settings.privacyBlock ?? "AI is unavailable for this workspace or role. Ask an owner to check AI settings."}</Notice>
    : <>
      <Button variant="quiet" onClick={() => setReview(token)}>{consent ? "Privacy" : "Review sharing"}</Button>
      {review === token && <Dialog title="External AI processing" close={() => setReview(undefined)} restoreFocus>
        <p>{description} will be processed by {provider}. Studio reduces the context and masks recognizable secrets. Check your text and attachments before sending.</p>
        <p>{settings.zeroRetention ? "Strict mode requires a zero-retention route and blocks requests when none is available."
          : "The provider may retain submitted data or use it for training under its terms."}</p>
        <p><a className="text-accent-ink underline" target="_blank" rel="noopener noreferrer" href="/ai-privacy">Read the AI privacy details</a></p>
        <div className="dp-dialog-actions">
          <Button onClick={() => setReview(undefined)}>Close</Button>
          <Button variant="primary" onClick={() => {
            if (consent) approvals.delete(token);
            else {
              if (approvals.size >= 64) approvals.delete(approvals.values().next().value!);
              approvals.add(token);
            }
            listeners.forEach((listener) => listener());
            setReview(undefined);
          }}>{consent ? "Withdraw consent" : "Allow for this session"}</Button>
        </div>
      </Dialog>}
    </>;
  return { consent, disclosure };
}
