import { describe, expect, it } from "vitest";

import { ChangeList, readiness } from "./changelist";
import type { GitChangedFile } from "./types";

const file = (path: string, xy: string, renamedFrom: string | null = null): GitChangedFile => ({
  path,
  xy,
  renamedFrom,
});

const FILES = [
  file("src/b.ts", ".M"),
  file("a.txt", "M."),
  file("notes.md", "??"),
  file("both.rs", "UU"),
  file("build/", "!!"),
  file("nested/", "??"),
];

describe("ChangeList", () => {
  it("groups the changes, leaving out ignored files and nested repositories", () => {
    const list = new ChangeList();
    list.update(FILES);
    expect(list.groups.map(({ group, rows }) => [group, rows.map((r) => r.path)])).toEqual([
      ["conflicts", ["both.rs"]],
      ["changes", ["a.txt", "src/b.ts"]],
      ["unversioned", ["notes.md"]],
    ]);
  });

  it("splits a path into a name and a folder", () => {
    const list = new ChangeList();
    list.update([file("src/deep/c.ts", ".M"), file("top.txt", ".M")]);
    expect(list.all.map((row) => [row.name, row.dir])).toEqual([
      ["c.ts", "src/deep"],
      ["top.txt", ""],
    ]);
  });

  it("includes tracked changes by default, but not untracked or conflicted files", () => {
    const list = new ChangeList();
    list.update(FILES);
    expect(list.included.map((row) => row.path)).toEqual(["a.txt", "src/b.ts"]);
  });

  it("remembers choices across updates and forgets files that are gone", () => {
    const list = new ChangeList();
    list.update(FILES);
    list.toggle("a.txt");
    list.toggle("notes.md");
    list.update(FILES);
    expect(list.included.map((row) => row.path)).toEqual(["notes.md", "src/b.ts"]);

    list.update([file("src/b.ts", ".M")]);
    list.update(FILES);
    // a.txt came back as a new change, so it starts out included again.
    expect(list.included.map((row) => row.path)).toEqual(["a.txt", "src/b.ts"]);
  });

  it("toggles whole groups and describes their state", () => {
    const list = new ChangeList();
    list.update(FILES);
    expect(list.selection("changes")).toBe("all");
    list.toggle("a.txt");
    expect(list.selection("changes")).toBe("some");
    list.setGroup("changes", false);
    expect(list.selection("changes")).toBe("none");
    list.setGroup("unversioned", true);
    expect(list.selection("unversioned")).toBe("all");
  });

  it("includes only the files at or under the given paths", () => {
    const list = new ChangeList();
    list.update([
      file("src/a.ts", ".M"),
      file("src/deep/b.ts", ".M"),
      file("srcother.ts", ".M"),
      file("new.txt", "??"),
    ]);
    list.only(["src", "new.txt"]);
    expect(list.included.map((row) => row.path)).toEqual(["new.txt", "src/a.ts", "src/deep/b.ts"]);
  });

  it("finds the changes under paths, leaving out untracked files", () => {
    const list = new ChangeList();
    list.update([file("src/a.ts", ".M"), file("src/new.ts", "??"), file("x", ".M")]);
    expect(list.changesUnder(["src"]).map((row) => row.path)).toEqual(["src/a.ts"]);
  });

  it("never includes conflicted files", () => {
    const list = new ChangeList();
    list.update(FILES);
    list.toggle("both.rs");
    list.setGroup("conflicts", true);
    expect(list.included.map((row) => row.path)).not.toContain("both.rs");
    expect(list.conflicts).toBe(1);
  });

  it("commits the old name of a renamed file along with the new one", () => {
    const list = new ChangeList();
    list.update([file("new.txt", "R.", "old.txt"), file("x", ".M")]);
    expect(list.commitPaths).toEqual(["new.txt", "old.txt", "x"]);
  });
});

describe("readiness", () => {
  const ready = { message: "m", amend: false, merging: false, conflicts: 0, included: 1 };

  it("is ready with a message and files", () => {
    expect(readiness(ready)).toEqual({ ready: true, hint: null });
  });

  it("explains what is missing", () => {
    expect(readiness({ ...ready, conflicts: 2 }).hint).toContain("conflicts");
    expect(readiness({ ...ready, message: "  " }).hint).toContain("message");
    expect(readiness({ ...ready, included: 0 }).hint).toContain("files");
  });

  it("lets an amend or a merge commit go without selected files", () => {
    expect(readiness({ ...ready, included: 0, amend: true }).ready).toBe(true);
    expect(readiness({ ...ready, included: 0, merging: true }).ready).toBe(true);
  });
});
