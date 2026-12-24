import { describe, expect, it, vi } from "vitest";

import {
  type CommitMenuRow,
  commitMenu,
  editorMenu,
  gitEntries,
  type GitItem,
  type TreeItem,
  treeMenu,
} from "./menus";
import type { MenuItem } from "./ports";

const actions = () => ({
  open: vi.fn(),
  compareFiles: vi.fn(),
  compareFolders: vi.fn(),
  compareWithClipboard: vi.fn(),
  compareWithActiveTab: vi.fn(),
  reveal: vi.fn(),
  newFile: vi.fn(),
  newFolder: vi.fn(),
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
      "New File…",
      "New Folder…",
      "—",
      "Open",
      "Compare with Clipboard",
      "Compare with Active Tab",
      "—",
      "Reveal in Finder",
    ]);
    run(items, "Compare with Clipboard");
    expect(a.compareWithClipboard).toHaveBeenCalledWith("/p/a.txt");
  });

  it("creates a new file inside a folder, or beside a file", () => {
    const a = actions();
    run(treeMenu([folder("/p/src")], a, false), "New File…");
    expect(a.newFile).toHaveBeenLastCalledWith("/p/src");
    run(treeMenu([file("/p/src/a.txt")], a, false), "New File…");
    expect(a.newFile).toHaveBeenLastCalledWith("/p/src");
    expect(labels(treeMenu([file("/p/a"), file("/p/b")], a, false))).not.toContain("New File…");
    run(treeMenu([file("/p/src/a.txt")], a, false), "New Folder…");
    expect(a.newFolder).toHaveBeenLastCalledWith("/p/src");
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
    expect(labels(treeMenu([folder("/x")], actions(), true))).toEqual([
      "New File…",
      "New Folder…",
      "—",
      "Reveal in Finder",
    ]);
  });
});

describe("editorMenu", () => {
  const editorActions = () => ({
    undo: vi.fn(),
    redo: vi.fn(),
    selectAll: vi.fn(),
    compareWithClipboard: vi.fn(),
    compareWithSaved: vi.fn(),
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

describe("commitMenu", () => {
  const commitActions = () => ({
    showDiff: vi.fn(),
    open: vi.fn(),
    resolve: vi.fn(),
    markResolved: vi.fn(),
    rollback: vi.fn(),
    showHistory: vi.fn(),
    compareWithBranch: vi.fn(),
  });
  const row = (
    path: string,
    group: CommitMenuRow["group"],
    state: CommitMenuRow["state"] = group === "unversioned" ? "untracked" : "modified",
  ): CommitMenuRow => ({ path, group, state });

  it("offers diff, open and rollback for one changed file", () => {
    const a = commitActions();
    const items = commitMenu([row("a.txt", "changes")], a);
    expect(labels(items)).toEqual([
      "Show Diff",
      "Open",
      "—",
      "Show History",
      "Compare with Branch…",
      "—",
      "Rollback…",
    ]);
    run(items, "Rollback…");
    expect(a.rollback).toHaveBeenCalledWith(["a.txt"]);
    run(items, "Show Diff");
    expect(a.showDiff).toHaveBeenCalledWith("a.txt");
  });

  it("offers resolving for a conflicted file", () => {
    const a = commitActions();
    const items = commitMenu([row("c.txt", "conflicts")], a);
    expect(labels(items)).toEqual(["Resolve…", "Mark as Resolved", "—", "Open"]);
    run(items, "Resolve…");
    expect(a.resolve).toHaveBeenCalledWith("c.txt");
    run(items, "Mark as Resolved");
    expect(a.markResolved).toHaveBeenCalledWith("c.txt");
  });

  it("offers only Open for an untracked file", () => {
    expect(labels(commitMenu([row("u", "unversioned")], commitActions()))).toEqual(["Open"]);
  });

  it("rolls back several changed files at once, skipping others", () => {
    const a = commitActions();
    const items = commitMenu(
      [row("a", "changes"), row("b", "changes"), row("u", "unversioned")],
      a,
    );
    expect(labels(items)).toEqual(["Rollback 2 Files…"]);
    run(items, "Rollback 2 Files…");
    expect(a.rollback).toHaveBeenCalledWith(["a", "b"]);
  });

  it("offers nothing for several files that cannot be rolled back", () => {
    expect(commitMenu([row("u", "unversioned"), row("c", "conflicts")], commitActions())).toEqual(
      [],
    );
  });
});

describe("Git entries", () => {
  const gitActions = () => ({
    showHistory: vi.fn(),
    compareWithLastCommit: vi.fn(),
    compareWithBranch: vi.fn(),
    annotate: vi.fn(),
    resolve: vi.fn(),
    commit: vi.fn(),
    add: vi.fn(),
    rollback: vi.fn(),
  });
  const item = (path: string, state: GitItem["state"], isDir = false): GitItem => ({
    path,
    isDir,
    state,
  });
  const gitLabels = (items: GitItem[], options?: { annotate: boolean }) =>
    labels(gitEntries(items, gitActions(), options));

  it("has nothing to offer outside a repository or for ignored files", () => {
    expect(gitLabels([item("/a", null)])).toEqual([]);
    expect(gitLabels([item("/a", "ignored")])).toEqual([]);
    expect(gitLabels([item("/a", null), item("/b", "ignored")])).toEqual([]);
  });

  it("offers history, comparisons and blame for a clean tracked file", () => {
    expect(gitLabels([item("/a", "clean")], { annotate: true })).toEqual([
      "Show History",
      "Compare with Branch…",
      "Annotate with Git Blame",
    ]);
  });

  it("leaves out blame where there is no editor", () => {
    expect(gitLabels([item("/a", "clean")])).not.toContain("Annotate with Git Blame");
  });

  it("adds the last commit, commit and rollback for a modified file", () => {
    expect(gitLabels([item("/a", "modified")], { annotate: true })).toEqual([
      "Show History",
      "Compare with Last Commit",
      "Compare with Branch…",
      "Annotate with Git Blame",
      "—",
      "Commit File…",
      "Rollback…",
    ]);
  });

  it("offers no history or comparison for a file that is only staged", () => {
    expect(gitLabels([item("/a", "added")])).toEqual(["Commit File…", "Rollback…"]);
  });

  it("offers adding, not history, for an untracked file", () => {
    expect(gitLabels([item("/a", "untracked")])).toEqual(["Commit File…", "Add to Git"]);
  });

  it("offers to resolve a conflicted file, first", () => {
    const a = gitActions();
    const items = gitEntries([item("/a", "conflicted")], a);
    expect(labels(items)).toEqual(["Resolve Conflicts…", "Show History"]);
    run(items, "Resolve Conflicts…");
    expect(a.resolve).toHaveBeenCalledWith("/a");
  });

  it("offers folder history and changes for a folder with changes", () => {
    expect(gitLabels([item("/d", "changed", true)])).toEqual([
      "Show Folder History",
      "—",
      "Commit Directory…",
      "Rollback…",
    ]);
  });

  it("offers only folder history for a clean folder", () => {
    expect(gitLabels([item("/d", "clean", true)])).toEqual(["Show Folder History"]);
  });

  it("acts on the right items for a mixed selection", () => {
    const a = gitActions();
    const items = gitEntries(
      [item("/m", "modified"), item("/u", "untracked"), item("/c", "clean"), item("/i", "ignored")],
      a,
    );
    expect(labels(items)).toEqual(["Commit 2 Items…", "Add to Git", "Rollback…"]);
    run(items, "Commit 2 Items…");
    expect(a.commit).toHaveBeenCalledWith(["/m", "/u"]);
    run(items, "Add to Git");
    expect(a.add).toHaveBeenCalledWith(["/u"]);
    run(items, "Rollback…");
    expect(a.rollback).toHaveBeenCalledWith(["/m"]);
  });

  it("passes history requests the path and whether it is a folder", () => {
    const a = gitActions();
    run(gitEntries([item("/d", "clean", true)], a), "Show Folder History");
    expect(a.showHistory).toHaveBeenCalledWith("/d", true);
    run(gitEntries([item("/f", "clean")], a), "Show History");
    expect(a.showHistory).toHaveBeenCalledWith("/f", false);
  });

  describe("in the file tree", () => {
    it("sits between the comparisons and Reveal in Finder", () => {
      const items = treeMenu([file("/p/a.txt")], actions(), true, {
        items: [item("/p/a.txt", "modified")],
        actions: gitActions(),
      });
      expect(labels(items)).toEqual([
        "New File…",
        "New Folder…",
        "—",
        "Open",
        "Compare with Clipboard",
        "Compare with Active Tab",
        "—",
        "Show History",
        "Compare with Last Commit",
        "Compare with Branch…",
        "—",
        "Commit File…",
        "Rollback…",
        "—",
        "Reveal in Finder",
      ]);
    });

    it("is absent outside a repository", () => {
      const items = treeMenu([file("/p/a.txt")], actions(), false, {
        items: [item("/p/a.txt", null)],
        actions: gitActions(),
      });
      expect(labels(items)).toEqual([
        "New File…",
        "New Folder…",
        "—",
        "Open",
        "Compare with Clipboard",
        "—",
        "Reveal in Finder",
      ]);
    });

    it("works for a folder", () => {
      const items = treeMenu([folder("/p/src")], actions(), false, {
        items: [item("/p/src", "changed", true)],
        actions: gitActions(),
      });
      expect(labels(items)).toEqual([
        "New File…",
        "New Folder…",
        "—",
        "Show Folder History",
        "—",
        "Commit Directory…",
        "Rollback…",
        "—",
        "Reveal in Finder",
      ]);
    });
  });

  describe("in the editor", () => {
    const editorActions = () => ({
      undo: vi.fn(),
      redo: vi.fn(),
      selectAll: vi.fn(),
      compareWithClipboard: vi.fn(),
      compareWithSaved: vi.fn(),
    });

    it("adds the Git entries of the file, with blame", () => {
      const items = editorMenu(
        { hasSelection: false, hasFile: true, git: item("/p/a.txt", "modified") },
        editorActions(),
        gitActions(),
      );
      expect(labels(items).slice(-8)).toEqual([
        "—",
        "Show History",
        "Compare with Last Commit",
        "Compare with Branch…",
        "Annotate with Git Blame",
        "—",
        "Commit File…",
        "Rollback…",
      ]);
    });

    it("has no Git entries for an untitled tab or a file outside a repository", () => {
      const plain = labels(editorMenu({ hasSelection: false, hasFile: false }, editorActions()));
      const outside = labels(
        editorMenu(
          { hasSelection: false, hasFile: true, git: item("/a", null) },
          editorActions(),
          gitActions(),
        ),
      );
      expect(outside).toEqual(plain);
      expect(outside).not.toContain("Show History");
    });
  });
});
