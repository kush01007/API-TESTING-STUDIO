/** Purpose: Keeps large Explorer trees bounded while preserving their complete keyboard order. */
import type { ExplorerRequest, ExplorerRow } from "./explorer-tree";

export const rowHeight = 29;
const overscan = 10;

export function explorerWindow<T extends ExplorerRequest>(rows: ExplorerRow<T>[], top: number, height: number, pinned?: string) {
  if (rows.length <= 100) return { start: 0, end: rows.length, parents: new Set<string>() };
  const start = Math.max(0, Math.min(rows.length - 1, Math.floor(top / rowHeight) - overscan));
  const end = Math.min(rows.length, start + Math.ceil(height / rowHeight) + overscan * 2);
  const parents = new Set<string>();
  const lookup = new Map(rows.map((row, i) => [row.id, i]));
  const include = (index: number) => {
    let parent = rows[index]?.parentId;
    while (parent && !parents.has(parent)) {
      parents.add(parent);
      parent = rows[lookup.get(parent)!]?.parentId;
    }
  };
  for (let i = start; i < end; i++) include(i);
  if (pinned) include(lookup.get(pinned) ?? -1);
  return { start, end, parents };
}
