/** Purpose: Verifies optimistic Explorer moves and rollback snapshots. */

import { expect, test } from "vitest";
import { optimisticCatalogMove } from "@/features/workspace/project-catalog";
import type { ProjectSummary } from "@/features/workspace/workspace-data";

const project: ProjectSummary = {
  id: "project-a", name: "Project A", description: "", requests: [], collections: [
    { id: "folder-a", name: "Folder A", parentCollectionId: null, children: [], requests: [] },
    { id: "folder-b", name: "Folder B", parentCollectionId: null, children: [], requests: [] },
  ],
};

test("restores the untouched catalog snapshot after an optimistic move fails", () => {
  const before = [project];
  const operation = optimisticCatalogMove(before, project.id, [{ kind: "folder", id: "folder-a" }], "folder-b");

  expect(operation.projects[0].collections.find(({ id }) => id === "folder-b")?.children.map(({ id }) => id)).toEqual(["folder-a"]);
  expect(before[0].collections.map(({ id }) => id)).toEqual(["folder-a", "folder-b"]);
  expect(operation.rollback()).toBe(before);
});
