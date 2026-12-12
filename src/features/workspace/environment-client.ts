/** Purpose: Loads and updates the authenticated user's environment selection and scoped metadata. */

import { useEffect, useRef, useState } from "react";
import { teamRequest } from "./team-client";
import type { EnvironmentDetails, EnvironmentList, EnvironmentSummary } from "./environment-data";

export function useProjectEnvironments(workspaceId?: string, projectId?: string) {
  const scope = workspaceId && projectId ? `${workspaceId}/${projectId}` : "";
  const [list, setList] = useState<{ scope: string; data?: EnvironmentList; error?: string }>();
  const [details, setDetails] = useState<{ scope: string; data?: EnvironmentDetails; error?: string }>();
  const selectionInProgress = useRef(false);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState<{ scope: string; message: string }>();
  const [reload, setReload] = useState(0);
  const data = list?.scope === scope ? list.data : undefined;
  const summary = data?.environments.find((row) => row.id === data.activeId);
  const missingSelection = Boolean(data?.activeId && !summary);
  const detailsScope = summary ? `${scope}/${summary.id}/${summary.updatedAt}` : "";
  const active = details?.scope === detailsScope ? details.data : undefined;
  const endpoint = `environments?${new URLSearchParams({ projectId: projectId ?? "" })}`;

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    teamRequest<EnvironmentList>(endpoint, "GET", undefined, controller.signal, workspaceId).then((data) => {
      if (!controller.signal.aborted) setList({ scope, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setList({ scope, error: error.message });
    });
    return () => controller.abort();
  }, [scope, workspaceId, endpoint, reload]);

  const selectedId = summary?.id;
  useEffect(() => {
    if (!detailsScope || !selectedId) return;
    const controller = new AbortController();
    teamRequest<EnvironmentDetails>(`${endpoint}&environmentId=${encodeURIComponent(selectedId)}`, "GET", undefined, controller.signal, workspaceId).then((data) => {
      if (!controller.signal.aborted) setDetails({ scope: detailsScope, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setDetails({ scope: detailsScope, error: error.message });
    });
    return () => controller.abort();
  }, [detailsScope, selectedId, workspaceId, endpoint, reload]);

  async function choose(id: string) {
    if (!scope || selectionInProgress.current) return;
    selectionInProgress.current = true;
    setSelecting(true);
    setSelectionError(undefined);
    try {
      const { activeId } = await teamRequest<{ activeId: string | null }>("environments", "PUT", { projectId, environmentId: id || null }, undefined, workspaceId);
      setList((previous) => previous?.scope === scope && previous.data ? { scope, data: { ...previous.data, activeId } } : previous);
    } catch (error) {
      setSelectionError({ scope, message: error instanceof Error ? error.message : "Could not select the environment." });
    } finally {
      selectionInProgress.current = false;
      setSelecting(false);
    }
  }

  function changeCatalog(update: (current: EnvironmentList) => EnvironmentList) {
    setList((previous) => previous?.scope === scope && previous.data ? { scope, data: update(previous.data) } : previous);
  }

  return {
    data, summary, active, choosing: selecting, choose,
    runnable: !scope || (Boolean(data) && !selecting && !missingSelection && (!summary || Boolean(active))),
    error: (list?.scope === scope && list.error) || (details?.scope === detailsScope && details.error) || (selectionError?.scope === scope && selectionError.message) ||
      (missingSelection ? "The active environment is no longer available. Refresh or choose No Environment." : ""),
    retry() { setSelectionError(undefined); setReload((value) => value + 1); },
    load(id: string) { return teamRequest<EnvironmentDetails>(`${endpoint}&environmentId=${encodeURIComponent(id)}`, "GET", undefined, undefined, workspaceId); },
    remember(row: EnvironmentSummary) {
      changeCatalog((before) => ({ ...before, environments: [...before.environments.filter(({ id }) => id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name)) }));
    },
    forget(id: string) {
      changeCatalog((before) => ({ environments: before.environments.filter((row) => row.id !== id), activeId: before.activeId === id ? null : before.activeId }));
    },
  };
}
