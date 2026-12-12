/**
 * Purpose: Opens the API Testing Playground on the application's home page.
 */

import { Playground } from "@/features/playground/playground";
import { workspaceEntry, type WorkspaceSearchParams } from "@/features/workspace/workspace-entry";

export default async function Home({ searchParams }: { searchParams: Promise<WorkspaceSearchParams> }) {
  return <Playground {...await workspaceEntry(searchParams)} />;
}
