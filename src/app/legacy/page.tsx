/** Purpose: Preserves the prior Playground interface for authenticated development reference. */

import { notFound } from "next/navigation";
import { Playground } from "@/features/playground/playground";
import { workspaceEntry, type WorkspaceSearchParams } from "@/features/workspace/workspace-entry";

export default async function LegacyPage({ searchParams }: { searchParams: Promise<WorkspaceSearchParams> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  return <Playground {...await workspaceEntry(searchParams)} />;
}
