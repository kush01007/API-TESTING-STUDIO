/** Purpose: Exposes authorized execution history, evidence inspection and confirmed deletion. */

import { historyDeletionIds, historyFilters, historyTime } from "@/features/workspace/history-data";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { deleteHistory, inspectHistory, listHistory } from "@/services/history-query";

export function GET(request: Request) {
  return workspaceResourceResponse(request, (tx, access) => {
    const params = new URL(request.url).searchParams;
    return params.has("id") ? inspectHistory(tx, access.id, idOf(params.get("id"))) : listHistory(tx, access.id, historyFilters(params));
  });
}

export function DELETE(request: Request) {
  return workspaceResourceResponse(request, (tx, access, input) => {
    if (input.mode === "selected") return deleteHistory(tx, access.id, historyDeletionIds(input.ids));
    if (input.mode !== "filtered" || input.confirmed !== true || typeof input.query !== "string" ||
        input.query.length > 2048 || typeof input.cutoff !== "string") throw new WorkspaceInputError("Confirm the filtered history deletion.");
    const cutoff = historyTime(input.cutoff);
    if (cutoff.getTime() > Date.now()) throw new WorkspaceInputError("Refresh History before clearing filtered records.");
    return deleteHistory(tx, access.id, undefined, historyFilters(new URLSearchParams(input.query)), cutoff);
  });
}
