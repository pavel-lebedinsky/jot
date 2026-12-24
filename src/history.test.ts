import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LogSession } from "./gitlog";
import { History } from "./history";
import type { FileChange, GitCommit, GitStatus } from "./core/types";
import { FakeBackend, FakePicker, fakeDialogs, type FakeDialogs } from "./testing/fakes";

const NOW = 1_750_000_000_000;
const status: GitStatus = {
  root: "/p",
  branch: { name: "main", oid: "abc", upstream: null, ahead: 0, behind: 0 },
  files: [],
  truncated: false,
  merging: false,
};

const commit = (n: number, patch: Partial<GitCommit> = {}): GitCommit => ({
  hash: String(n).repeat(40).slice(0, 40),
  parents: [
    String(n - 1)
      .repeat(40)
      .slice(0, 40),
  ],
  author: "Ann",
  email: "a@b.c",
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

describe("History", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let picker: FakePicker;
  let current: GitStatus | null;
  let activePath: string | null;
  let versions: ReturnType<typeof vi.fn>;
  let showLog: ReturnType<typeof vi.fn<(session: LogSession) => Promise<void>>>;
  let opened: string[];
  let shownVersions: unknown[];
  let refreshed: boolean[];
  let copied: string[];
  let history: History;

  const pickLabel = (label: string) => (items: { label: string; value: unknown }[]) =>
    items.find((item) => item.label === label)?.value ?? null;
  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    picker = new FakePicker();
    current = status;
    activePath = "/p/src/a.ts";
    versions = vi.fn(() => Promise.resolve());
    showLog = vi.fn(() => Promise.resolve());
    opened = [];
    shownVersions = [];
    refreshed = [];
    copied = [];
    history = new History({
      backend,
      dialogs,
      picker,
      clipboard: { writeText: (text) => Promise.resolve(void copied.push(text)) },
      compare: { versions, showLog } as never,
      status: () => current,
      activePath: () => activePath,
      now: () => NOW,
      openFile: (path) => Promise.resolve(void opened.push(path)),
      openVersion: (version, content) => void shownVersions.push({ version, content }),
      refresh: () => Promise.resolve(void refreshed.push(true)),
    });
  });

  describe("Open This Version", () => {
    /** The log's file menu entry for a file a commit changed. */
    const openThisVersion = async () => {
      backend.gitLog.mockResolvedValue([commit(1)]);
      backend.gitCommitChanges.mockResolvedValue([change("src/a.ts")]);
      await history.repositoryLog();
      const session = showLog.mock.calls[0]?.[0];
      if (!session) throw new Error("no log was shown");
      await session.start();
      const hash = session.model.rows[0]?.hash ?? "";
      await session.select(hash);
      const item = session
        .fileMenu(hash, "src/a.ts")
        .find((entry) => "label" in entry && entry.label === "Open This Version");
      if (!item || !("action" in item)) throw new Error("no Open This Version");
      item.action();
      await new Promise((resolve) => setTimeout(resolve));
      return hash;
    };

    it("reads the file at that commit and shows it", async () => {
      backend.gitShowFile.mockResolvedValue("then\n");
      const hash = await openThisVersion();
      expect(backend.gitShowFile).toHaveBeenCalledWith("/p", hash, "src/a.ts");
      expect(shownVersions).toEqual([
        { version: { root: "/p", rev: hash, path: "src/a.ts" }, content: "then\n" },
      ]);
    });

    it("says so when the file is not there", async () => {
      backend.gitShowFile.mockResolvedValue(null);
      await openThisVersion();
      expect(shownVersions).toEqual([]);
      expect(dialogs.showInfo).toHaveBeenCalled();
    });
  });

  describe("the log views", () => {
    const opensWith = async (open: () => Promise<void>): Promise<LogSession> => {
      await open();
      const session = showLog.mock.calls[0]?.[0];
      if (!session) throw new Error("no log was shown");
      return session;
    };

    it("shows the repository log", async () => {
      const session = await opensWith(() => history.repositoryLog());
      expect(session.model).toMatchObject({ title: "Git Log", scope: "repository" });
    });

    it("shows the history of the active file", async () => {
      const session = await opensWith(() => history.fileHistory());
      expect(session.model).toMatchObject({ title: "History: a.ts", scope: "file" });
    });

    it("shows the history of a folder", async () => {
      const session = await opensWith(() => history.pathHistory("/p/src", "folder"));
      expect(session.model).toMatchObject({ title: "History: src", scope: "folder" });
    });

    it("needs a saved file for a file history", async () => {
      activePath = null;
      await history.fileHistory();
      expect(showLog).not.toHaveBeenCalled();
      expect(dialogs.showInfo).toHaveBeenCalledWith(
        "Show History needs a saved file in the active tab.",
      );
    });

    it("starts the log at a commit for a click in the blame gutter", async () => {
      const session = await opensWith(() => history.showCommitByHash(commit(2).hash));
      expect(session.model.title).toBe("Git Log from 2222222");
      expect(session.model.filter.branch).toBe(commit(2).hash);
    });

    it("says so outside a repository", async () => {
      current = null;
      await history.repositoryLog();
      expect(showLog).not.toHaveBeenCalled();
      expect(dialogs.showInfo).toHaveBeenCalledWith("This folder is not a Git repository.");
    });

    describe("what the views can do", () => {
      beforeEach(() => {
        backend.gitLog.mockResolvedValue([commit(2, { path: "src/a.ts" })]);
        backend.gitRelativePath.mockResolvedValue("src/a.ts");
        backend.gitCommitChanges.mockResolvedValue([change("src/a.ts"), change("b.txt")]);
      });

      it("shows a file's change as the parent's version against the commit's", async () => {
        backend.gitShowFile.mockImplementation((_f, rev) =>
          Promise.resolve(rev === commit(2).hash ? "after\n" : "before\n"),
        );
        const session = await opensWith(() => history.fileHistory());
        await session.start();
        await session.open(commit(2).hash);
        expect(versions).toHaveBeenCalledWith({
          fileName: "a.ts",
          left: { title: "a.ts @ 1111111", text: "before\n" },
          right: { title: "a.ts @ 2222222", text: "after\n" },
        });
      });

      it("follows a rename when reading the parent's version", async () => {
        backend.gitCommitChanges.mockResolvedValue([
          change("src/a.ts", { status: "R", oldPath: "src/old.ts" }),
        ]);
        backend.gitShowFile.mockResolvedValue("x\n");
        const session = await opensWith(() => history.fileHistory());
        await session.start();
        await session.open(commit(2).hash);
        expect(backend.gitShowFile).toHaveBeenCalledWith("/p", commit(1).hash, "src/old.ts");
      });

      it("shows the first commit's file against nothing", async () => {
        backend.gitLog.mockResolvedValue([commit(1, { parents: [], path: "src/a.ts" })]);
        backend.gitCommitChanges.mockResolvedValue([change("src/a.ts", { status: "A" })]);
        backend.gitShowFile.mockResolvedValue("new\n");
        const session = await opensWith(() => history.fileHistory());
        await session.start();
        await session.open(commit(1).hash);
        expect(versions).toHaveBeenCalledWith({
          fileName: "a.ts",
          left: { title: "a.ts (did not exist)", text: "" },
          right: { title: "a.ts @ 1111111", text: "new\n" },
        });
      });

      it("compares a commit's file with the working file", async () => {
        backend.gitShowFile.mockResolvedValue("then\n");
        const session = await opensWith(() => history.repositoryLog());
        await session.start();
        const items = session.fileMenu(commit(2).hash, "b.txt");
        const compare = items.find(
          (item) => "label" in item && item.label === "Compare with Local",
        );
        if (compare && "action" in compare) compare.action();
        await vi.waitFor(() => expect(versions).toHaveBeenCalled());
        expect(backend.gitShowFile).toHaveBeenCalledWith("/p", commit(2).hash, "b.txt");
        expect(versions).toHaveBeenCalledWith({
          fileName: "b.txt",
          left: { title: "b.txt @ 2222222", text: "then\n" },
          right: { path: "/p/b.txt" },
        });
      });

      it("opens the local file and nests another file's history", async () => {
        const session = await opensWith(() => history.repositoryLog());
        await session.start();
        const items = session.fileMenu(commit(2).hash, "b.txt");
        for (const label of ["Open Local File", "Show History for File"]) {
          const item = items.find((entry) => "label" in entry && entry.label === label);
          if (item && "action" in item) item.action();
        }
        await vi.waitFor(() => expect(showLog).toHaveBeenCalledTimes(2));
        expect(opened).toEqual(["/p/b.txt"]);
        expect(showLog.mock.calls[1]?.[0].model.title).toBe("History: b.txt");
      });
    });
  });

  describe("comparing with other versions", () => {
    beforeEach(() => {
      backend.gitRelativePath.mockResolvedValue("src/a.ts");
    });

    it("compares with a branch", async () => {
      backend.gitBranches.mockResolvedValue([
        { name: "main", remote: false, current: true, upstream: null, date: 0 },
        { name: "dev", remote: false, current: false, upstream: null, date: 1 },
      ]);
      backend.gitShowFile.mockResolvedValue("dev text\n");
      picker.script = [pickLabel("dev")];
      await history.compareWithBranch();
      expect(backend.gitShowFile).toHaveBeenCalledWith("/p", "dev", "src/a.ts");
      expect(versions).toHaveBeenCalledWith({
        fileName: "a.ts",
        left: { title: "a.ts @ dev", text: "dev text\n" },
        right: { path: "/p/src/a.ts" },
      });
    });

    it("compares with any revision typed in", async () => {
      backend.gitShowFile.mockResolvedValue("old\n");
      picker.typed = ["v1.0"];
      await history.compareWithRevision();
      expect(backend.gitShowFile).toHaveBeenCalledWith("/p", "v1.0", "src/a.ts");
      expect(versions).toHaveBeenCalled();
    });

    it("says when the file did not exist there", async () => {
      backend.gitShowFile.mockResolvedValue(null);
      picker.typed = ["v0"];
      await history.compareWithRevision();
      expect(dialogs.showInfo).toHaveBeenCalledWith("a.ts does not exist at v0.");
      expect(versions).not.toHaveBeenCalled();
    });

    it("reports a binary file", async () => {
      backend.gitShowFile.mockRejectedValue(new Error("src/a.ts is a binary file at v0"));
      picker.typed = ["v0"];
      await history.compareWithRevision();
      expect(dialogs.showError).toHaveBeenCalledWith("src/a.ts is a binary file at v0");
    });
  });

  describe("comparing a branch with the current commit", () => {
    it("lists the differing files and shows each, current commit on the left", async () => {
      backend.gitDiffNames.mockResolvedValue([change("x.txt"), change("y.txt", { status: "A" })]);
      backend.gitShowFile.mockImplementation((_f, rev) =>
        Promise.resolve(rev === "HEAD" ? "mine\n" : "theirs\n"),
      );
      picker.script = [pickLabel("x.txt"), () => null];
      await history.compareBranchWithCurrent("dev");
      expect(backend.gitDiffNames).toHaveBeenCalledWith("/p", "HEAD", "dev");
      expect(versions).toHaveBeenCalledWith({
        fileName: "x.txt",
        left: { title: "x.txt @ HEAD", text: "mine\n" },
        right: { title: "x.txt @ dev", text: "theirs\n" },
      });
    });

    it("says when nothing differs", async () => {
      await history.compareBranchWithCurrent("dev");
      expect(dialogs.showInfo).toHaveBeenCalledWith(
        '"dev" has no differences from the current commit.',
      );
    });
  });
});
