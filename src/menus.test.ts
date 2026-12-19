import { describe, expect, it, vi } from "vitest";

import { editorMenu, type TreeItem, treeMenu } from "./menus";
import type { MenuItem } from "./ports";

const actions = () => ({
  open: vi.fn(),
  compareFiles: vi.fn(),
  compareFolders: vi.fn(),
  compareWithClipboard: vi.fn(),
  compareWithActiveTab: vi.fn(),
  reveal: vi.fn(),
});

const file = (path: string): TreeItem => ({ path, isDir: false });
const folder = (path: string): TreeItem => ({ path, isDir: true });

function labels(items: MenuItem[]): string[] {
  return items.map((item) => ("label" in item ? item.label : "native" in item ? item.native : "—"));
}

function run(items: MenuItem[], label: string): void {
  const item = items.find((candidate) => "label" in candidate && candidate.label === label);
  if (!item || !("action" in item)) throw new Error(`no "${label}" item`);
  item.action();
}

describe("treeMenu", () => {
  it("offers to open, compare with the clipboard or the active tab, and reveal one file", () => {
    const a = actions();
    const items = treeMenu([file("/p/a.txt")], a, true);
    expect(labels(items)).toEqual([
      "Open",
      "Compare with Clipboard",
      "Compare with Active Tab",
      "—",
      "Reveal in Finder",
    ]);
    run(items, "Compare with Clipboard");
    expect(a.compareWithClipboard).toHaveBeenCalledWith("/p/a.txt");
  });

  it("leaves out Compare with Active Tab when there is nothing to compare with", () => {
    expect(labels(treeMenu([file("/p/a.txt")], actions(), false))).not.toContain(
      "Compare with Active Tab",
    );
  });

  it("compares two or three files in the order they were selected", () => {
    const a = actions();
    run(treeMenu([file("/b"), file("/a")], a, true), "Compare Files");
    expect(a.compareFiles).toHaveBeenCalledWith(["/b", "/a"]);
    expect(labels(treeMenu([file("/a"), file("/b"), file("/c")], a, true))).toEqual([
      "Open 3 Files",
      "Compare Files",
    ]);
  });

  it("compares two or three folders", () => {
    const a = actions();
    const items = treeMenu([folder("/x"), folder("/y")], a, true);
    expect(labels(items)).toEqual(["Compare Folders"]);
    run(items, "Compare Folders");
    expect(a.compareFolders).toHaveBeenCalledWith(["/x", "/y"]);
  });

  it("offers no comparison for mixed or too many rows", () => {
    expect(labels(treeMenu([file("/a"), folder("/x")], actions(), true))).toEqual(["Open"]);
    const four = ["/a", "/b", "/c", "/d"].map(file);
    expect(labels(treeMenu(four, actions(), true))).toEqual(["Open 4 Files"]);
  });

  it("offers only Reveal for one folder", () => {
    expect(labels(treeMenu([folder("/x")], actions(), true))).toEqual(["Reveal in Finder"]);
  });
});

describe("editorMenu", () => {
  const editorActions = () => ({
    undo: vi.fn(),
    redo: vi.fn(),
    selectAll: vi.fn(),
    compareWithClipboard: vi.fn(),
    compareWithSaved: vi.fn(),
    compareWithLastCommit: vi.fn(),
  });

  it("names what is compared with the clipboard", () => {
    const withSelection = editorMenu({ hasSelection: true, hasFile: true }, editorActions());
    expect(labels(withSelection)).toContain("Compare Selection with Clipboard");
    const without = editorMenu({ hasSelection: false, hasFile: true }, editorActions());
    expect(labels(without)).toContain("Compare with Clipboard");
  });

  it("disables comparisons that need a saved file", () => {
    const items = editorMenu({ hasSelection: false, hasFile: false }, editorActions());
    const saved = items.find((item) => "label" in item && item.label === "Compare with Saved");
    expect(saved && "enabled" in saved && saved.enabled).toBe(false);
  });
});
