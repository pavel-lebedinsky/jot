import { beforeEach, describe, expect, it, vi } from "vitest";

import { GitLog, type LogActions, type LogOptions } from "./gitlog";
import type { FileChange, GitCommit } from "./core/types";
import { FakeBackend, FakePicker, fakeDialogs, type FakeDialogs } from "./testing/fakes";

const NOW = 1_750_000_000_000;

const hash = (n: number) => String(n).repeat(40).slice(0, 40);
const commit = (n: number, patch: Partial<GitCommit> = {}): GitCommit => ({
  hash: hash(n),
  parents: n > 1 ? [hash(n - 1)] : [],
  author: "Ann",
  email: "ann@example.com",
  date: NOW / 1000 - n * 3600,
  refs: [],
  subject: `Commit ${n}`,
  body: "",
  path: null,
  ...patch,
});
const change = (path: string, patch: Partial<FileChange> = {}): FileChange => ({
  status: "M",
  path,
  oldPath: null,
  ...patch,
});

describe("GitLog", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let picker: FakePicker;
  let copied: string[];
  let actions: { [K in keyof LogActions]: ReturnType<typeof vi.fn> & LogActions[K] };
  let notified: number;

  const create = (options: Partial<LogOptions> = {}) => {
    const log = new GitLog(
      {
        backend,
        dialogs,
        picker,
        clipboard: { writeText: (text) => Promise.resolve(void copied.push(text)) },
        actions,
        root: "/p",
        now: () => NOW,
      },
      { title: "Log", scope: "repository", path: null, ...options },
    );
    log.onChange(() => notified++);
    return log;
  };

  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    picker = new FakePicker();
    copied = [];
    notified = 0;
    actions = {
      showChange: vi.fn(() => Promise.resolve()),
      compareWithLocal: vi.fn(() => Promise.resolve()),
      openVersion: vi.fn(() => Promise.resolve()),
      openLocal: vi.fn(() => Promise.resolve()),
      showHistory: vi.fn(() => Promise.resolve()),
      refresh: vi.fn(() => Promise.resolve()),
    };
    backend.gitLog.mockResolvedValue([commit(3), commit(2), commit(1)]);
    backend.gitCommitChanges.mockResolvedValue([change("a.txt"), change("src/b.ts")]);
    backend.gitBranches.mockResolvedValue([
      { name: "main", remote: false, current: true, upstream: null, date: 0 },
      { name: "origin/main", remote: true, current: false, upstream: null, date: 0 },
    ]);
  });

  describe("the repository log", () => {
    it("lists commits and selects the newest, showing its files", async () => {
      const log = create();
      await log.start();

      expect(backend.gitLog).toHaveBeenCalledWith("/p", { skip: 0, limit: 100 });
      expect(log.model.rows.map((row) => [row.shortHash, row.subject, row.age])).toEqual([
        ["3333333", "Commit 3", "3 hours ago"],
        ["2222222", "Commit 2", "2 hours ago"],
        ["1111111", "Commit 1", "1 hour ago"],
      ]);
      expect(log.model.selected).toBe(hash(3));
      expect(log.model.details?.files?.map((file) => [file.name, file.dir])).toEqual([
        ["a.txt", ""],
        ["b.ts", "src"],
      ]);
      expect(notified).toBeGreaterThan(0);
    });

    it("shows the full message and author of the selected commit", async () => {
      backend.gitLog.mockResolvedValue([
        commit(2, { body: "Long\n\nbody", parents: [hash(1), hash(5)] }),
      ]);
      const log = create();
      await log.start();
      expect(log.model.details).toMatchObject({
        subject: "Commit 2",
        body: "Long\n\nbody",
        author: "Ann",
        email: "ann@example.com",
        parents: ["1111111", "5555555"],
      });
    });

    it("decorates commits with branch, remote and tag labels", async () => {
      backend.gitLog.mockResolvedValue([
        commit(2, { refs: ["HEAD -> main", "origin/main", "tag: v1"] }),
      ]);
      const log = create();
      await log.start();
      expect(log.model.rows[0]?.refs).toEqual([
        { name: "main", kind: "head" },
        { name: "origin/main", kind: "remote" },
        { name: "v1", kind: "tag" },
      ]);
      expect(log.model.branches).toEqual(["main", "origin/main"]);
    });

    it("shows files while loading as unknown, then the list", async () => {
      let finish: (changes: FileChange[]) => void = () => {};
      backend.gitCommitChanges.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      const log = create();
      const starting = log.start();
      await vi.waitFor(() => expect(log.model.details).not.toBeNull());
      expect(log.model.details?.files).toBeNull();
      finish([change("x")]);
      await starting;
      expect(log.model.details?.files).toHaveLength(1);
    });

    it("ignores a slow answer for a commit that is no longer selected", async () => {
      const finishers: ((changes: FileChange[]) => void)[] = [];
      backend.gitCommitChanges.mockImplementation(
        () => new Promise((resolve) => finishers.push(resolve)),
      );
      const log = create();
      const first = log.start();
      await vi.waitFor(() => expect(finishers).toHaveLength(1));
      const second = log.select(hash(2));
      await vi.waitFor(() => expect(finishers).toHaveLength(2));
      finishers[1]?.([change("second")]);
      await second;
      finishers[0]?.([change("first")]);
      await first;
      expect(log.model.details?.files?.map((f) => f.path)).toEqual(["second"]);
    });

    it("loads more pages while a page was full", async () => {
      const page = Array.from({ length: 100 }, (_, i) => commit(i + 1));
      backend.gitLog.mockResolvedValueOnce(page).mockResolvedValueOnce([commit(101)]);
      const log = create();
      await log.start();
      expect(log.model.hasMore).toBe(true);

      await log.loadMore();

      expect(backend.gitLog).toHaveBeenLastCalledWith("/p", { skip: 100, limit: 100 });
      expect(log.model.rows).toHaveLength(101);
      expect(log.model.hasMore).toBe(false);
    });

    it("reloads from the start when a filter changes, keeping the selection if it is still listed", async () => {
      const log = create();
      await log.start();
      await log.select(hash(2));
      backend.gitLog.mockResolvedValue([commit(2)]);

      await log.setFilter({ text: " fix ", author: "Ann" });

      expect(backend.gitLog).toHaveBeenLastCalledWith("/p", {
        skip: 0,
        limit: 100,
        text: "fix",
        author: "Ann",
      });
      expect(log.model.rows).toHaveLength(1);
      expect(log.model.selected).toBe(hash(2));
    });

    it("selects the first match when the selected commit is filtered out", async () => {
      const log = create();
      await log.start();
      backend.gitLog.mockResolvedValue([commit(1)]);
      await log.setFilter({ text: "x" });
      expect(log.model.selected).toBe(hash(1));
    });

    it("clears the details when nothing matches", async () => {
      const log = create();
      await log.start();
      backend.gitLog.mockResolvedValue([]);
      await log.setFilter({ text: "nothing" });
      expect(log.model.details).toBeNull();
      expect(log.model.selected).toBeNull();
    });

    it("can show all branches or start from one", async () => {
      const log = create();
      await log.start();
      await log.setFilter({ branch: null });
      expect(backend.gitLog).toHaveBeenLastCalledWith("/p", { skip: 0, limit: 100, all: true });
      await log.setFilter({ branch: "origin/main" });
      expect(backend.gitLog).toHaveBeenLastCalledWith("/p", {
        skip: 0,
        limit: 100,
        rev: "origin/main",
      });
    });

    it("starts from the given revision", async () => {
      const log = create({ rev: hash(2) });
      await log.start();
      expect(backend.gitLog).toHaveBeenCalledWith("/p", { skip: 0, limit: 100, rev: hash(2) });
    });

    it("shows a failure in the view instead of throwing", async () => {
      backend.gitLog.mockRejectedValue(new Error("bad revision"));
      const log = create();
      await log.start();
      expect(log.model.error).toBe("bad revision");
      expect(log.model.rows).toEqual([]);
      expect(log.model.loading).toBe(false);
    });
  });

  describe("a file's history", () => {
    beforeEach(() => backend.gitRelativePath.mockResolvedValue("src/b.ts"));

    it("asks for the file's commits and marks the file in each commit's list", async () => {
      const log = create({ scope: "file", path: "/p/src/b.ts", title: "History: b.ts" });
      await log.start();
      expect(backend.gitLog).toHaveBeenCalledWith("/p", {
        skip: 0,
        limit: 100,
        path: "/p/src/b.ts",
      });
      expect(log.model.details?.files?.map((f) => [f.path, f.focused])).toEqual([
        ["a.txt", false],
        ["src/b.ts", true],
      ]);
    });

    it("finds the file under the name it had in that commit", async () => {
      backend.gitLog.mockResolvedValue([commit(2, { path: "src/old.ts" })]);
      backend.gitCommitChanges.mockResolvedValue([
        change("src/b.ts", { status: "R", oldPath: "src/old.ts" }),
        change("src/old.ts", { status: "D" }),
      ]);
      const log = create({ scope: "file", path: "/p/src/b.ts", title: "" });
      await log.start();
      expect(log.model.details?.files?.filter((f) => f.focused).map((f) => f.path)).toEqual([
        "src/old.ts",
      ]);
    });

    it("draws a file's history, followed across renames, as one track", async () => {
      // Git's --follow reports real parents, which may not be listed.
      backend.gitLog.mockResolvedValue([
        commit(5, { parents: [hash(4)] }),
        commit(3, { parents: [hash(2)] }),
      ]);
      const log = create({ scope: "file", path: "/p/src/b.ts", title: "" });
      await log.start();
      expect(log.model.rows.map((row) => row.graph.width)).toEqual([1, 1]);
      expect(log.model.rows[1]?.graph.lines).toEqual([{ kind: "in", from: 0, to: 0, color: 0 }]);
    });

    it("opens the file's change on double-click", async () => {
      const log = create({ scope: "file", path: "/p/src/b.ts", title: "" });
      await log.start();
      await log.open(hash(2));
      expect(actions.showChange).toHaveBeenCalledWith(
        expect.objectContaining({ hash: hash(2) }),
        change("src/b.ts"),
      );
    });

    it("in the repository log, opens a commit's only file, or leaves the choice to the view", async () => {
      const log = create();
      await log.start();
      // Two files: nothing to pick for the user.
      expect(await log.open(hash(2))).toBe(false);
      expect(actions.showChange).not.toHaveBeenCalled();

      backend.gitCommitChanges.mockResolvedValue([change("only.txt")]);
      expect(await log.open(hash(1))).toBe(true);
      expect(actions.showChange).toHaveBeenCalledWith(
        expect.objectContaining({ hash: hash(1) }),
        change("only.txt"),
      );
    });

    it("lays out the branch tracks of the loaded commits", async () => {
      backend.gitLog.mockResolvedValue([
        commit(4, { parents: [hash(3), hash(2)] }),
        commit(3, { parents: [hash(1)] }),
        commit(2, { parents: [hash(1)] }),
        commit(1),
      ]);
      const log = create();
      await log.start();
      expect(log.model.rows.map((row) => row.graph.column)).toEqual([0, 0, 1, 0]);
      expect(log.model.rows[0]?.graph.merge).toBe(true);
    });

    it("keeps the tracks while filtering by text or author", async () => {
      const log = create();
      await log.start();
      await log.setFilter({ text: "fix" });
      expect(log.model.rows.every((row) => row.graph.width > 0)).toBe(true);
      await log.setFilter({ text: "", author: "Ann" });
      expect(log.model.rows.every((row) => row.graph.width > 0)).toBe(true);
      await log.setFilter({ author: "" });
      expect(log.model.rows.every((row) => row.graph.width > 0)).toBe(true);
    });

    it("confirms a copy until the next action", async () => {
      const log = create();
      await log.start();
      const copyHash = log.commitMenu(hash(2)).find((i) => "label" in i && i.label === "Copy Hash");
      if (!copyHash || !("action" in copyHash)) throw new Error("no Copy Hash");
      copyHash.action();
      await vi.waitFor(() => expect(log.model.notice).toBe("Copied the hash"));
      expect(copied).toEqual([hash(2)]);
      await log.select(hash(1));
      expect(log.model.notice).toBeNull();
    });

    it("stops telling a listener about changes once it unsubscribes", async () => {
      const log = create();
      let heard = 0;
      const stop = log.onChange(() => heard++);
      await log.start();
      const before = heard;
      expect(before).toBeGreaterThan(0);
      stop();
      await log.select(hash(2));
      expect(heard).toBe(before);
    });

    it("offers change and compare entries for a commit", async () => {
      const log = create({ scope: "file", path: "/p/src/b.ts", title: "" });
      await log.start();
      const labels = log
        .commitMenu(hash(3))
        .flatMap((item) => ("label" in item ? [item.label] : []));
      expect(labels).toEqual([
        "Show Changes",
        "Compare with Local",
        "Copy Hash",
        "Copy Message",
        "New Branch from Here…",
      ]);
    });
  });

  describe("a folder's history", () => {
    it("marks the files inside the folder", async () => {
      backend.gitRelativePath.mockResolvedValue("src");
      const log = create({ scope: "folder", path: "/p/src", title: "" });
      await log.start();
      expect(log.model.details?.files?.map((f) => [f.path, f.focused])).toEqual([
        ["a.txt", false],
        ["src/b.ts", true],
      ]);
    });
  });

  describe("menus", () => {
    const labelled = (items: ReturnType<GitLog["commitMenu"]>) =>
      items.flatMap((item) => ("label" in item ? [item] : []));

    it("copies the hash and the message", async () => {
      backend.gitLog.mockResolvedValue([commit(2, { body: "More" })]);
      const log = create();
      await log.start();
      const [hashItem, messageItem] = labelled(log.commitMenu(hash(2)));
      hashItem?.action();
      messageItem?.action();
      await vi.waitFor(() => expect(copied).toHaveLength(2));
      expect(copied).toEqual([hash(2), "Commit 2\n\nMore"]);
    });

    it("creates a branch at a commit", async () => {
      const log = create();
      await log.start();
      picker.typed = ["fix/it"];
      labelled(log.commitMenu(hash(2)))
        .at(-1)
        ?.action();
      await vi.waitFor(() => expect(actions.refresh).toHaveBeenCalled());
      expect(backend.gitCreateBranch).toHaveBeenCalledWith("/p", "fix/it", hash(2));
    });

    it("refuses an invalid branch name", async () => {
      const log = create();
      await log.start();
      picker.typed = ["bad name"];
      labelled(log.commitMenu(hash(2)))
        .at(-1)
        ?.action();
      await vi.waitFor(() => expect(dialogs.showError).toHaveBeenCalled());
      expect(backend.gitCreateBranch).not.toHaveBeenCalled();
    });

    it("offers diff, compare, open and history for a file of a commit", async () => {
      const log = create();
      await log.start();
      const items = labelled(log.fileMenu(hash(3), "src/b.ts"));
      expect(items.map((item) => item.label)).toEqual([
        "Show Diff",
        "Compare with Local",
        "Open This Version",
        "Open Local File",
        "Show History for File",
        "Copy Path",
      ]);
      items[0]?.action();
      items[1]?.action();
      items[2]?.action();
      items[3]?.action();
      items[4]?.action();
      expect(actions.showChange).toHaveBeenCalled();
      expect(actions.compareWithLocal).toHaveBeenCalled();
      expect(actions.openVersion).toHaveBeenCalledWith(
        expect.objectContaining({ hash: hash(3) }),
        "src/b.ts",
      );
      expect(actions.openLocal).toHaveBeenCalledWith("src/b.ts");
      expect(actions.showHistory).toHaveBeenCalledWith("src/b.ts");
    });

    it("disables local entries for a file the commit deleted", async () => {
      backend.gitCommitChanges.mockResolvedValue([change("gone.txt", { status: "D" })]);
      const log = create();
      await log.start();
      const items = labelled(log.fileMenu(hash(3), "gone.txt"));
      const enabled = Object.fromEntries(
        items.map((item) => [item.label, "enabled" in item ? item.enabled : true]),
      );
      expect(enabled["Compare with Local"]).toBe(false);
      expect(enabled["Open This Version"]).toBe(false);
      expect(enabled["Open Local File"]).toBe(false);
    });
  });
});
