/** Purpose: Verifies optimistic Explorer moves and rollback snapshots. */

import { expect, test } from "vitest";
import { moveCatalogResources } from "@/features/workspace/project-catalog";
import type { ProjectSummary } from "@/features/workspace/workspace-data";

const project: ProjectSummary = {
  id: "project-a", name: "Project A", description: "", requests: [], collections: [
    { id: "folder-a", name: "Folder A", parentCollectionId: null, children: [], requests: [] },
    { id: "folder-b", name: "Folder B", parentCollectionId: null, children: [], requests: [] },
  ],
};

test("projects optimistic moves without changing the authoritative catalog", () => {
  const projected = moveCatalogResources(project, [{ kind: "folder", id: "folder-a" }], "folder-b");
  expect(projected.collections.find(({ id }) => id === "folder-b")?.children.map(({ id }) => id)).toEqual(["folder-a"]);
  expect(project.collections.map(({ id }) => id)).toEqual(["folder-a", "folder-b"]);
  expect(moveCatalogResources(project, [{ kind: "folder", id: "folder-a" }], "missing")).toBe(project);
});
