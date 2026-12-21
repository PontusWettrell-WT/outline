import type { NavigationNode } from "@shared/types";
import { subtreeDocumentIds } from "./coverage";

function node(
  id: string,
  children: NavigationNode[] = [],
  isDraft?: boolean
): NavigationNode {
  return { id, title: id, url: `/doc/${id}`, children, isDraft };
}

const structure = [
  node("a", [node("a1", [node("a1x")]), node("a2")]),
  node("b", [node("b1")]),
];

describe("subtreeDocumentIds", () => {
  it("returns every id depth-first for the whole collection", () => {
    expect(subtreeDocumentIds(structure, null)).toEqual([
      "a",
      "a1",
      "a1x",
      "a2",
      "b",
      "b1",
    ]);
  });

  it("returns only the descendants of a nested root", () => {
    expect(subtreeDocumentIds(structure, "a")).toEqual(["a1", "a1x", "a2"]);
    expect(subtreeDocumentIds(structure, "a1")).toEqual(["a1x"]);
  });

  it("skips draft nodes and their subtrees", () => {
    const withDraft = [node("a", [node("d", [node("dx")], true), node("a2")])];
    expect(subtreeDocumentIds(withDraft, null)).toEqual(["a", "a2"]);
    expect(subtreeDocumentIds(withDraft, "a")).toEqual(["a2"]);
  });

  it("returns an empty list for an unknown root", () => {
    expect(subtreeDocumentIds(structure, "missing")).toEqual([]);
  });
});
