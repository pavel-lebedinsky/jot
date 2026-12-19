import { describe, expect, it } from "vitest";

import {
  branchLabel,
  branchParts,
  branchTooltip,
  buildStates,
  fileState,
  isDirty,
  summarize,
} from "./gitstatus";
import type { GitBranch, GitChangedFile, GitStatus } from "./types";

const branch = (patch: Partial<GitBranch> = {}): GitBranch => ({
  name: "main",
  oid: "1234567890",
  upstream: null,
  ahead: 0,
  behind: 0,
  ...patch,
});

const status = (files: [string, string][], root = "/p"): GitStatus => ({
  root,
  branch: branch(),
  files: files.map(([path, xy]): GitChangedFile => ({ path, xy, renamedFrom: null })),
  truncated: false,
  merging: false,
});

describe("fileState", () => {
  it("classifies Git's codes", () => {
    expect(fileState(".M")).toBe("modified");
    expect(fileState("M.")).toBe("modified");
    expect(fileState("MM")).toBe("modified");
    expect(fileState("A.")).toBe("added");
    expect(fileState("AM")).toBe("added");
    expect(fileState(".D")).toBe("deleted");
    expect(fileState("R.")).toBe("renamed");
    expect(fileState("??")).toBe("untracked");
    expect(fileState("!!")).toBe("ignored");
    for (const code of ["UU", "AA", "DD", "AU", "UA", "DU", "UD"]) {
      expect(fileState(code)).toBe("conflicted");
    }
  });
});

describe("buildStates", () => {
  it("looks files up by absolute path", () => {
    const states = buildStates(
      status([
        ["a.txt", ".M"],
        ["src/b.rs", "??"],
      ]),
    );
    expect(states.get("/p/a.txt")).toBe("modified");
    expect(states.get("/p/src/b.rs")).toBe("untracked");
    expect(states.get("/p/clean.txt")).toBeNull();
  });

  it("marks the folders that contain changes", () => {
    const states = buildStates(
      status([
        ["a/b/c.txt", ".M"],
        ["x/y.txt", "A."],
      ]),
    );
    expect(states.get("/p/a")).toBe("changed");
    expect(states.get("/p/a/b")).toBe("changed");
    expect(states.get("/p/x")).toBe("changed");
    expect(states.get("/p/other")).toBeNull();
  });

  it("lets a conflict show on every folder above it", () => {
    const states = buildStates(
      status([
        ["a/b/x.txt", ".M"],
        ["a/b/c/conflict.txt", "UU"],
      ]),
    );
    expect(states.get("/p/a")).toBe("conflicted");
    expect(states.get("/p/a/b")).toBe("conflicted");
    expect(states.get("/p/a/b/c")).toBe("conflicted");
  });

  it("treats everything inside an ignored folder as ignored", () => {
    const states = buildStates(
      status([
        ["build/", "!!"],
        ["notes.log", "!!"],
      ]),
    );
    expect(states.get("/p/build")).toBe("ignored");
    expect(states.get("/p/build/deep/out.o")).toBe("ignored");
    expect(states.get("/p/notes.log")).toBe("ignored");
    expect(states.get("/p/builder")).toBeNull();
  });

  it("does not mark folders for ignored files", () => {
    expect(buildStates(status([["a/x.log", "!!"]])).get("/p/a")).toBeNull();
  });

  it("uses the folder's path style", () => {
    const states = buildStates(status([["src/a.rs", ".M"]], "C:\\work\\p"));
    expect(states.get("C:\\work\\p\\src\\a.rs")).toBe("modified");
    expect(states.get("C:\\work\\p\\src")).toBe("changed");
  });
});

describe("branch display", () => {
  it("labels the branch with its state", () => {
    expect(branchLabel(branch(), false)).toBe("⎇ main");
    expect(branchLabel(branch(), true)).toBe("⎇ main*");
    expect(branchLabel(branch({ ahead: 2, behind: 1 }), true)).toBe("⎇ main* ↑2 ↓1");
    expect(branchLabel(branch({ ahead: 3 }), false)).toBe("⎇ main ↑3");
  });

  it("describes a detached HEAD by its commit", () => {
    expect(branchLabel(branch({ name: null }), false)).toBe("⎇ detached at 1234567");
  });

  it("explains the branch in a tooltip", () => {
    expect(branchTooltip(branch({ upstream: "origin/main", ahead: 1 }), true)).toBe(
      "Branch main\nUpstream origin/main: 1 ahead, 0 behind\nUncommitted changes",
    );
    expect(branchTooltip(branch(), false)).toBe(
      "Branch main\nNo upstream branch\nNo uncommitted changes",
    );
    expect(branchTooltip(branch({ name: null }), false)).toContain("HEAD is detached");
  });
});

describe("isDirty", () => {
  it("ignores ignored files", () => {
    expect(isDirty(status([["x.log", "!!"]]))).toBe(false);
    expect(
      isDirty(
        status([
          ["x.log", "!!"],
          ["a", "??"],
        ]),
      ),
    ).toBe(true);
    expect(isDirty(status([]))).toBe(false);
  });
});

describe("summarize", () => {
  it("shows the branch for a repository", () => {
    const summary = summarize({ kind: "repository", ...status([["a", ".M"]]) });
    expect(summary).toMatchObject({ name: "⎇ main*", counts: "" });
    expect(summary?.tooltip).toContain("Uncommitted changes");
  });

  it("says when a list was cut short", () => {
    const summary = summarize({ kind: "repository", ...status([]), truncated: true });
    expect(summary).toMatchObject({ name: "⎇ main", counts: "(partial)" });
  });

  it("keeps the counts apart from the name, so only the name is cut short", () => {
    const long = branch({ name: "feature/a-very-long-branch-name-indeed", ahead: 2, behind: 1 });
    expect(branchParts(long, true)).toEqual({
      name: "⎇ feature/a-very-long-branch-name-indeed*",
      counts: "↑2 ↓1",
    });
  });

  it("shows nothing without a repository, or when Git cannot be used", () => {
    expect(summarize({ kind: "notRepository" })).toBeNull();
    expect(summarize({ kind: "unavailable", reason: "git is not installed" })).toBeNull();
  });
});
