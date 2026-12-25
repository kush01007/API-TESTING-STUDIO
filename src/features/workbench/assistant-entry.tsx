/** Purpose: Opens one shared Workbench Assistant from contextual tools. */

import { createContext, useContext } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/features/playground/workspace-controls";
import type { AssistantAttachment } from "@/ai/assistant-data";

export type AssistantEntry = { prompt?: string; attachments?: AssistantAttachment[]; projectId?: string; at?: number };
export const AssistantEntryContext = createContext<((entry: AssistantEntry) => void) | undefined>(undefined);
export const useAssistantEntry = () => useContext(AssistantEntryContext);

export function AssistantAction({ label, prompt, attachments, disabled, projectId }: {
  label: string; prompt: string; attachments: () => AssistantAttachment[]; disabled?: boolean; projectId?: string;
}) {
  const open = useAssistantEntry();
  return open ? <Button variant="quiet" disabled={disabled} onClick={() => open({ prompt, projectId, attachments: attachments() })}>
    <Sparkles size={13} aria-hidden="true" />{label}
  </Button> : null;
}
