/** Purpose: Loads and updates the authenticated user's environment selection and scoped metadata. */

import { useEffect, useRef, useState } from "react";
import { teamRequest } from "./team-client";
import type { EnvironmentDetails, EnvironmentList, EnvironmentSummary } from "./environment-data";

export function useProjectEnvironments(workspaceId?: string, projectId?: string) {
  const scope = workspaceId && projectId ? `${workspaceId}/${projectId}` : "";
  const [list, setList] = useState<{ scope: string; revision: number; data?: EnvironmentList; error?: string }>();
  const listRead = useRef<{ scope: string; controller: AbortController } | null>(null);
  const [details, setDetails] = useState<{ scope: string; revision: number; data?: EnvironmentDetails; error?: string }>();
  const selectionInProgress = useRef(false);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState<{ scope: string; message: string }>();
  const [reload, setReload] = useState(0);
  const data = list?.scope === scope ? list.data : undefined;
  const listCurrent = list?.scope === scope && list.revision === reload;
  const summary = data?.environments.find((row) => row.id === data.activeId);
  const missingSelection = Boolean(data?.activeId && !summary);
  const detailsScope = summary ? `${scope}/${summary.id}/${summary.updatedAt}` : "";
  const active = details?.scope === detailsScope ? details.data : undefined;
  const endpoint = `environments?${new URLSearchParams({ projectId: projectId ?? "" })}`;

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const reading = { scope, controller };
    listRead.current = reading;
    teamRequest<EnvironmentList>(endpoint, "GET", undefined, controller.signal, workspaceId).then((data) => {
      if (!controller.signal.aborted) setList({ scope, revision: reload, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setList({ scope, revision: reload, error: error.message });
    }).finally(() => { if (listRead.current === reading) listRead.current = null; });
    return () => { controller.abort(); if (listRead.current === reading) listRead.current = null; };
  }, [scope, workspaceId, endpoint, reload]);

  const selectedId = summary?.id;
  const selectedRevision = summary?.updatedAt;
  useEffect(() => {
    if (!detailsScope || !selectedId) return;
    const controller = new AbortController();
    teamRequest<EnvironmentDetails>(`${endpoint}&environmentId=${encodeURIComponent(selectedId)}`, "GET", undefined, controller.signal, workspaceId).then((data) => {
      if (!controller.signal.aborted) {
        // The list and details are separate requests. Never execute with mixed revisions.
        setDetails(data.updatedAt === selectedRevision ? { scope: detailsScope, revision: reload, data }
          : { scope: detailsScope, revision: reload, error: "The active environment changed while loading. Retry to refresh it." });
      }
    }).catch((error) => {
      if (!controller.signal.aborted) setDetails({ scope: detailsScope, revision: reload, error: error.message });
    });
    return () => controller.abort();
  }, [detailsScope, selectedId, selectedRevision, workspaceId, endpoint, reload]);

  async function choose(id: string) {
    if (!scope || !listCurrent || !data || selectionInProgress.current) return;
    selectionInProgress.current = true;
    setSelecting(true);
    setSelectionError(undefined);
    try {
      const { activeId } = await teamRequest<{ activeId: string | null }>("environments", "PUT", { projectId, environmentId: id || null }, undefined, workspaceId);
      changeCatalog((previous) => ({ ...previous, activeId }));
    } catch (error) {
      setSelectionError({ scope, message: error instanceof Error ? error.message : "Could not select the environment." });
    } finally {
      selectionInProgress.current = false;
      setSelecting(false);
    }
  }

  function changeCatalog(update: (current: EnvironmentList) => EnvironmentList) {
    // An older GET must never overwrite a just-completed mutation. Refresh only if a read overlaps.
    if (listRead.current?.scope === scope) {
      listRead.current.controller.abort();
      listRead.current = null;
      setReload((value) => value + 1);
    }
    setList((previous) => previous?.scope === scope && previous.data ? { ...previous, data: update(previous.data) } : previous);
  }

  return {
    data, summary, active, choosing: selecting || Boolean(data && !listCurrent), choose,
    runnable: !scope || (Boolean(data) && listCurrent && !selecting && !missingSelection && (!summary || (Boolean(active) && details?.revision === reload))),
    error: (listCurrent && list?.error) || (details?.scope === detailsScope && details.revision === reload && details.error) || (selectionError?.scope === scope && selectionError.message) ||
      (listCurrent && missingSelection ? "The active environment is no longer available. Refresh or choose No Environment." : ""),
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
