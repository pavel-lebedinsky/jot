import { describe, expect, it, vi } from "vitest";

import { buildStates } from "./core/gitstatus";
import type { GitStatus } from "./core/types";
import { type GitContextActions, GitContext } from "./gitcontext";

function status(root: string, files: [string, string][] = []): GitStatus {
  return {
    root,
    branch: { name: "main", oid: "1", upstream: null, ahead: 0, behind: 0 },
    files: files.map(([path, xy]) => ({ path, xy, renamedFrom: null })),
    truncated: false,
    merging: false,
  };
}

function context(current: GitStatus | null): GitContext {
  const repo = new GitContext();
  repo.setStatus(current);
  if (current) repo.setStates(buildStates(current));
  return repo;
}

const actions = (): GitContextActions => ({
  showHistory: vi.fn(),
  compareWithLastCommit: vi.fn(),
  compareWithBranch: vi.fn(),
  annotate: vi.fn(),
  resolve: vi.fn(),
  commit: vi.fn(),
  add: vi.fn(),
  rollback: vi.fn(),
});

describe("GitContext", () => {
  it("describes files inside the repository with their state, and others without one", () => {
    const repo = context(status("/p", [["a.txt", ".M"]]));
    expect(repo.item("/p/a.txt", false).state).toBe("modified");
    expect(repo.item("/p/b.txt", false).state).toBe("clean");
    expect(repo.item("/elsewhere/c.txt", false).state).toBeNull();
  });

  it("knows the repository's own folder", () => {
    const repo = context(status("/p"));
    expect(repo.item("/p", true).state).toBe("clean");
    expect(repo.relative("/p")).toBe("");
  });

  it("works with Windows paths", () => {
    const repo = context(status("C:\\work\\repo", [["src/a.ts", ".M"]]));
    expect(repo.item("C:\\work\\repo\\src\\a.ts", false).state).toBe("modified");
    expect(repo.relatives(["C:\\work\\repo\\src\\a.ts", "D:\\x"])).toEqual(["src/a.ts"]);
    expect(repo.absolute("src/a.ts")).toBe("C:\\work\\repo\\src\\a.ts");
  });

  it("has nothing to say outside a repository", () => {
    const repo = context(null);
    expect(repo.item("/p/a", false).state).toBeNull();
    expect(repo.relative("/p/a")).toBeNull();
    expect(repo.absolute("a")).toBeNull();
  });

  it("forgets the file states when the folder stops being a repository", () => {
    const repo = context(status("/p", [["a.txt", ".M"]]));
    repo.setStatus(null);
    repo.setStatus(status("/p"));
    expect(repo.item("/p/a.txt", false).state).toBe("clean");
  });

  it("hands the controllers repository-relative paths", () => {
    const repo = context(status("C:\\repo"));
    const done = actions();
    const menu = repo.menuActions(done);
    menu.commit(["C:\\repo\\a", "C:\\other\\b"]);
    menu.add(["C:\\repo\\dir"]);
    menu.rollback(["C:\\repo"]);
    menu.resolve("C:\\repo\\c");
    menu.resolve("C:\\other\\c");
    menu.showHistory("C:\\repo\\dir", true);
    expect(done.commit).toHaveBeenCalledWith(["a"]);
    expect(done.add).toHaveBeenCalledWith(["dir"]);
    expect(done.rollback).toHaveBeenCalledWith([""]);
    expect(done.resolve).toHaveBeenCalledTimes(1);
    expect(done.resolve).toHaveBeenCalledWith("c");
    expect(done.showHistory).toHaveBeenCalledWith("C:\\repo\\dir", "folder");
  });
});
