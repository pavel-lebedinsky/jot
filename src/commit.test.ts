import { beforeEach, describe, expect, it, vi } from "vitest";

import { Commit, type CommitModel } from "./commit";
import type { GitChangedFile, GitStatus } from "./core/types";
import { FakeBackend, fakeDialogs, type FakeDialogs } from "./testing/fakes";

const file = (path: string, xy: string, renamedFrom: string | null = null): GitChangedFile => ({
  path,
  xy,
  renamedFrom,
});

const status = (files: GitChangedFile[], patch: Partial<GitStatus> = {}): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid: "abc", upstream: null, ahead: 0, behind: 0 },
  files,
  truncated: false,
  merging: false,
  ...patch,
});

describe("Commit", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let models: CommitModel[];
  let drafts: Map<string, string>;
  let unsaved: Set<string>;
  let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let app: {
    openPath: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>;
    checkDisk: ReturnType<typeof vi.fn<() => Promise<void>>>;
  };
  let compare: {
    fileWithLastCommit: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>;
    resolveFile: ReturnType<typeof vi.fn<(path: string) => Promise<boolean>>>;
  };
  let commit: Commit;

  const model = (): CommitModel => {
    const last = models.at(-1);
    if (!last) throw new Error("nothing rendered");
    return last;
  };

  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    models = [];
    drafts = new Map();
    unsaved = new Set();
    refresh = vi.fn(() => Promise.resolve());
    app = { openPath: vi.fn(() => Promise.resolve()), checkDisk: vi.fn(() => Promise.resolve()) };
    compare = {
      fileWithLastCommit: vi.fn(() => Promise.resolve()),
      resolveFile: vi.fn<(path: string) => Promise<boolean>>(() => Promise.resolve(true)),
    };
    commit = new Commit({
      backend,
      dialogs,
      app: { ...app, hasUnsavedChanges: (path) => unsaved.has(path) },
      compare,
      drafts: {
        load: (root) => drafts.get(root) ?? "",
        save: (root, message) => void drafts.set(root, message),
      },
      refresh,
      view: { render: (value) => models.push(value) },
    });
  });

  describe("from the file tree", () => {
    beforeEach(() => {
      commit.setStatus(
        status([
          file("src/a.ts", ".M"),
          file("src/deep/b.ts", "M."),
          file("src/new.ts", "??"),
          file("top.txt", ".M"),
        ]),
      );
      dialogs.confirm.mockResolvedValue(true);
    });

    it("rolls back the changes under a folder, leaving untracked files", async () => {
      await commit.rollbackUnder(["src"]);
      expect(dialogs.confirm).toHaveBeenCalledWith(
        "Roll back all changes to 2 files? This cannot be undone.",
        "Roll Back",
      );
      expect(backend.gitRollback).toHaveBeenCalledWith("/p", ["src/a.ts", "src/deep/b.ts"]);
      expect(app.checkDisk).toHaveBeenCalled();
    });

    it("rolls back everything from the repository's own folder", async () => {
      await commit.rollbackUnder([""]);
      expect(backend.gitRollback).toHaveBeenCalledWith("/p", [
        "src/a.ts",
        "src/deep/b.ts",
        "top.txt",
      ]);
    });

    it("explains when there is nothing to roll back", async () => {
      await commit.rollbackUnder(["docs"]);
      expect(dialogs.showInfo).toHaveBeenCalledWith("There are no changes to roll back there.");
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });

    it("refuses while a tab has unsaved changes to a file", async () => {
      unsaved.add("/p/src/a.ts");
      await commit.rollbackUnder(["src"]);
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining('"a.ts" has unsaved'));
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });

    it("adds files to Git and refreshes, reporting a failure", async () => {
      await commit.add(["src/new.ts"]);
      expect(backend.gitStage).toHaveBeenCalledWith("/p", ["src/new.ts"]);
      expect(refresh).toHaveBeenCalledTimes(1);

      backend.gitStage.mockRejectedValue(new Error("index.lock exists"));
      await commit.add(["src/new.ts"]);
      expect(dialogs.showError).toHaveBeenCalledWith("index.lock exists");
      expect(refresh).toHaveBeenCalledTimes(2);
    });

    it("does nothing outside a repository", async () => {
      commit.setStatus(null);
      await commit.add(["a"]);
      await commit.rollbackUnder(["a"]);
      expect(backend.gitStage).not.toHaveBeenCalled();
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });
  });

  describe("the list", () => {
    it("is unavailable outside a repository", () => {
      commit.setStatus(null);
      expect(model()).toMatchObject({ available: false, count: 0, groups: [] });
    });

    it("lists changes in groups and counts them", () => {
      commit.setStatus(status([file("a.txt", ".M"), file("new.txt", "??"), file("x", "UU")]));
      expect(model().available).toBe(true);
      expect(model().count).toBe(3);
      expect(model().groups.map((g) => [g.title, g.rows.map((r) => r.path)])).toEqual([
        ["Merge Conflicts", ["x"]],
        ["Changes", ["a.txt"]],
        ["Unversioned Files", ["new.txt"]],
      ]);
    });

    it("toggles files and groups", () => {
      commit.setStatus(status([file("a", ".M"), file("b", ".M"), file("u", "??")]));
      commit.toggle("a");
      expect(model().groups[0]?.selection).toBe("some");
      commit.toggleGroup("changes");
      expect(model().groups[0]?.selection).toBe("all");
      commit.toggleGroup("changes");
      expect(model().groups[0]?.selection).toBe("none");
      commit.toggleGroup("unversioned");
      expect(model().groups[1]?.selection).toBe("all");
    });
  });

  describe("the message", () => {
    it("is kept as a draft for each repository", () => {
      drafts.set("/p", "work in progress");
      commit.setStatus(status([]));
      expect(model().message).toBe("work in progress");

      commit.setMessage("more");
      expect(drafts.get("/p")).toBe("more");
    });

    it("is not replaced by a refresh", () => {
      commit.setStatus(status([file("a", ".M")]));
      commit.setMessage("typing");
      commit.setStatus(status([file("a", ".M"), file("b", ".M")]));
      expect(model().message).toBe("typing");
    });
  });

  describe("committing", () => {
    beforeEach(() => {
      commit.setStatus(
        status([file("a.txt", ".M"), file("new.txt", "R.", "old.txt"), file("u.txt", "??")]),
      );
    });

    it("waits for a message and files", () => {
      expect(model()).toMatchObject({ canCommit: false, hint: "Enter a commit message" });
      commit.setMessage("Do it");
      expect(model().canCommit).toBe(true);
      commit.toggleGroup("changes");
      expect(model()).toMatchObject({ canCommit: false, hint: "Select the files to commit" });
    });

    it("commits the included files, with the old names of renamed ones", async () => {
      commit.setMessage("Do it");
      await commit.commit();

      expect(backend.gitCommit).toHaveBeenCalledWith("/p", {
        message: "Do it",
        paths: ["a.txt", "new.txt", "old.txt"],
        amend: false,
      });
      expect(model()).toMatchObject({ message: "", error: null, busy: false });
      expect(drafts.get("/p")).toBe("");
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("keeps the message and shows why a commit failed", async () => {
      backend.gitCommit.mockRejectedValue(new Error("pre-commit hook failed: lint"));
      commit.setMessage("Do it");
      await commit.commit();

      expect(model()).toMatchObject({
        message: "Do it",
        error: "pre-commit hook failed: lint",
        busy: false,
      });
      expect(drafts.get("/p")).toBe("Do it");
    });

    it("does nothing while it is not ready", async () => {
      await commit.commit();
      expect(backend.gitCommit).not.toHaveBeenCalled();
    });

    it("does not start a second commit while one is running", async () => {
      let finish: () => void = () => {};
      backend.gitCommit.mockImplementationOnce(
        () => new Promise<string>((resolve) => (finish = () => resolve("ok"))),
      );
      commit.setMessage("Do it");
      const first = commit.commit();
      expect(model().busy).toBe(true);
      expect(model().canCommit).toBe(false);
      await commit.commit();
      finish();
      await first;
      expect(backend.gitCommit).toHaveBeenCalledTimes(1);
    });

    it("is blocked by merge conflicts", () => {
      commit.setStatus(status([file("a.txt", ".M"), file("c.txt", "UU")]));
      commit.setMessage("Do it");
      expect(model()).toMatchObject({
        canCommit: false,
        hint: "Resolve the merge conflicts first",
      });
    });
  });

  describe("amending", () => {
    beforeEach(() => {
      commit.setStatus(status([file("a.txt", ".M")]));
      backend.gitHeadMessage.mockResolvedValue("Last message");
    });

    it("brings in the last message, and takes it away again", async () => {
      await commit.setAmend(true);
      expect(model()).toMatchObject({ amend: true, message: "Last message" });
      await commit.setAmend(false);
      expect(model()).toMatchObject({ amend: false, message: "" });
    });

    it("keeps a message that was typed", async () => {
      commit.setMessage("Mine");
      await commit.setAmend(true);
      expect(model().message).toBe("Mine");
      expect(backend.gitHeadMessage).not.toHaveBeenCalled();
    });

    it("can amend without any file selected", async () => {
      commit.toggleGroup("changes");
      await commit.setAmend(true);
      await commit.commit();
      expect(backend.gitCommit).toHaveBeenCalledWith("/p", {
        message: "Last message",
        paths: [],
        amend: true,
      });
    });
  });

  describe("rolling back", () => {
    beforeEach(() => {
      commit.setStatus(
        status([file("a.txt", ".M"), file("b.txt", "R.", "c.txt"), file("u", "??")]),
      );
    });

    it("asks, then throws the changes away and reloads open files", async () => {
      await commit.rollback(["a.txt", "b.txt"]);
      expect(dialogs.confirm).toHaveBeenCalledWith(
        "Roll back all changes to 2 files? This cannot be undone.",
        "Roll Back",
      );
      expect(backend.gitRollback).toHaveBeenCalledWith("/p", ["a.txt", "b.txt", "c.txt"]);
      expect(refresh).toHaveBeenCalled();
      expect(app.checkDisk).toHaveBeenCalled();
    });

    it("does nothing when the question is declined", async () => {
      dialogs.confirm.mockResolvedValue(false);
      await commit.rollback(["a.txt"]);
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });

    it("refuses while a tab has unsaved edits of the file", async () => {
      unsaved.add("/p/a.txt");
      await commit.rollback(["a.txt"]);
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining('"a.txt" has unsaved'));
      expect(dialogs.confirm).not.toHaveBeenCalled();
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });

    it("leaves untracked files alone", async () => {
      await commit.rollback(["u"]);
      expect(dialogs.confirm).not.toHaveBeenCalled();
      expect(backend.gitRollback).not.toHaveBeenCalled();
    });

    it("reports a failure", async () => {
      backend.gitRollback.mockRejectedValue(new Error("locked"));
      await commit.rollback(["a.txt"]);
      expect(dialogs.showError).toHaveBeenCalledWith("locked");
    });
  });

  describe("files", () => {
    beforeEach(() => commit.setStatus(status([file("src/a.txt", ".M"), file("c.txt", "UU")])));

    it("opens a file and shows its diff, using absolute paths", async () => {
      await commit.open("src/a.txt");
      expect(app.openPath).toHaveBeenCalledWith("/p/src/a.txt");
      await commit.showDiff("src/a.txt");
      expect(compare.fileWithLastCommit).toHaveBeenCalledWith("/p/src/a.txt");
    });

    it("marks a conflict resolved once the merge is applied", async () => {
      await commit.resolve("c.txt");
      expect(compare.resolveFile).toHaveBeenCalledWith("/p/c.txt");
      expect(backend.gitStage).toHaveBeenCalledWith("/p", ["c.txt"]);
      expect(refresh).toHaveBeenCalled();
    });

    it("leaves a conflict alone when the merge is cancelled", async () => {
      compare.resolveFile.mockResolvedValue(false);
      await commit.resolve("c.txt");
      expect(backend.gitStage).not.toHaveBeenCalled();
    });

    it("can mark a conflict resolved without the merge view", async () => {
      await commit.markResolved("c.txt");
      expect(backend.gitStage).toHaveBeenCalledWith("/p", ["c.txt"]);
    });
  });
});
