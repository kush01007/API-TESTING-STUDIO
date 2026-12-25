/** Purpose: Verifies optimistic Explorer moves and rollback snapshots. */

import { expect, test } from "vitest";
import { moveCatalogResources, previewCopies } from "@/features/workspace/project-catalog";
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

test("duplicates stay in their parent, use pending IDs and skip selected descendants", () => {
  const request = { id: "request-a", name: "List", method: "GET" as const };
  const source = { ...project, collections: [{ ...project.collections[0], requests: [request] }, project.collections[1]] };
  const selected = [{ kind: "folder" as const, id: "folder-a" }, { kind: "request" as const, id: request.id }];
  const duplicate = previewCopies(source, selected, "duplicate", null);
  expect(duplicate.collections).toHaveLength(3);
  expect(duplicate.collections[2]).toMatchObject({ name: "Folder A (copy)", pending: true });
  expect(duplicate.collections[2].id).not.toBe("folder-a");
  expect(duplicate.collections[0].requests).toEqual([request]);
  const pasted = previewCopies(source, [selected[1]], "copy", "folder-b");
  expect(pasted.collections[1].requests[0]).toMatchObject({ name: "List (copy)", pending: true });
  expect(source.collections[1].requests).toHaveLength(0);
});
