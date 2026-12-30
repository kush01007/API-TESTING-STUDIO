/** Purpose: Verifies visible hierarchy, selection order and breadcrumb ancestry. */

import { expect, test } from "vitest";
import { explorerWindow, rowHeight } from "@/features/workbench/explorer-window";
import { explorerFolderPath, explorerSelection, visibleExplorerRows } from "@/features/workbench/explorer-tree";

const request = (id: string) => ({ id, draft: { name: id, method: null } });

test("windows large hierarchies without dropping nested ancestors or a pinned rename", () => {
  const many = { ...project, requests: Array.from({ length: 1200 }, (_, i) => request("row-" + i)) };
  const rows = visibleExplorerRows(many, "", () => true);
  const bottom = explorerWindow(rows, rows.length * rowHeight - 400, 400, "deep");
  expect(bottom.end).toBe(rows.length);
  expect(bottom.end - bottom.start).toBeLessThan(40);
  expect(bottom.parents).toEqual(new Set(["nested", "a"]));
  const filtered = visibleExplorerRows(many, "deep", () => true);
  expect(explorerWindow(filtered, 1e6, 400).end).toBe(3);
});
const nested = { id: "nested", name: "Nested", children: [], requests: [request("deep")] };
const a = { id: "a", name: "Folder A", children: [nested], requests: [request("request-a")] };
const b = { id: "b", name: "Folder B", children: [], requests: [request("request-b")] };
const project = { id: "project", name: "Project", folders: [a, b], requests: [request("root")] };

test("closing a folder hides only its descendants and keeps the actual row order and depth", () => {
  const rows = (closed: string[]) => visibleExplorerRows(project, "", (id) => !closed.includes(id))
    .map(({ id, depth, parentId }) => [id, depth, parentId]);
  expect(rows([])).toEqual([
    ["a", 1, null], ["nested", 2, "a"], ["deep", 3, "nested"], ["request-a", 2, "a"],
    ["b", 1, null], ["request-b", 2, "b"], ["root", 1, null],
  ]);
  expect(rows(["a"])).toEqual([["a", 1, null], ["b", 1, null], ["request-b", 2, "b"], ["root", 1, null]]);
  expect(rows(["nested"]).map(([id]) => id)).toEqual(["a", "nested", "request-a", "b", "request-b", "root"]);
  expect(rows(["project"])).toEqual([]);
});

test("keeps a matching branch visible when one of its ancestors is collapsed in search", () => {
  expect(visibleExplorerRows(project, "deep", (id) => id !== "nested").map(({ id }) => id)).toEqual(["a", "nested"]);
});

test("ranges follow visible row order and a normal click clears multi-selection", () => {
  const ordered = visibleExplorerRows(project, "", (id) => id !== "nested").map(({ kind, id }) => ({ kind, id }));
  const range = explorerSelection(ordered, [ordered[0]], ordered[3], "range", "a");
  expect(range.map(({ id }) => id)).toEqual(["a", "nested", "request-a", "b"]);
  expect(explorerSelection(ordered, range, ordered[1], "toggle")).toEqual([ordered[0], ordered[2], ordered[3]]);
  expect(explorerSelection(ordered, range, ordered[4], "single")).toEqual([ordered[4]]);
  expect(explorerSelection(ordered, range, ordered[4], "range", "deep")).toEqual([ordered[4]]);
});

test("derives a complete folder path and treats project root as an empty path", () => {
  expect(explorerFolderPath(project.folders, "nested").map(({ id }) => id)).toEqual(["a", "nested"]);
  expect(explorerFolderPath(project.folders, "b")).toEqual([b]);
  expect(explorerFolderPath(project.folders, null)).toEqual([]);
});
