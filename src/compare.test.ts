import type { LogSession } from "./gitlog";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./app";
import {
  Compare,
  type CompareViewPort,
  type Diff3Request,
  type Diff3Result,
  type DiffRequest,
  type DiffResult,
  type FolderRequest,
  type MergeOutcome,
  type MergeRequest,
} from "./compare";
import { FakeBackend, FakeEditor, fakeDialogs, type FakeDialogs } from "./testing/fakes";

/** A view that records what it was asked to show and answers as scripted. */
class FakeView implements CompareViewPort {
  isOpen = false;
  diff: DiffRequest | null = null;
  merge: MergeRequest | null = null;
  answerDiff: (request: DiffRequest) => DiffResult = (r) => ({
    left: r.left.text,
    right: r.right.text,
  });
  answerMerge: (request: MergeRequest) => MergeOutcome = () => ({ applied: false, text: "" });
  diff3: Diff3Request | null = null;
  answerDiff3: (request: Diff3Request) => Diff3Result = (r) => [
    r.panes[0].text,
    r.panes[1].text,
    r.panes[2].text,
  ];
  folders: FolderRequest | null = null;
  /** What the user does in the folder list before closing it. */
  browseFolders: (request: FolderRequest) => Promise<void> = () => Promise.resolve();

  logs: LogSession[] = [];
  showLog(session: LogSession): Promise<void> {
    this.logs.push(session);
    return Promise.resolve();
  }

  showDiff3(request: Diff3Request): Promise<Diff3Result> {
    this.diff3 = request;
    return Promise.resolve(this.answerDiff3(request));
  }

  showFolders(request: FolderRequest): Promise<void> {
    this.folders = request;
    return this.browseFolders(request);
  }

  showDiff(request: DiffRequest): Promise<DiffResult> {
    this.diff = request;
    return Promise.resolve(this.answerDiff(request));
  }

  showMerge(request: MergeRequest): Promise<MergeOutcome> {
    this.merge = request;
    return Promise.resolve(this.answerMerge(request));
  }
}

describe("Compare", () => {
  let backend: FakeBackend;
  let editor: FakeEditor;
  let dialogs: FakeDialogs;
  let view: FakeView;
  let clipboardText: string;
  let app: App;
  let compare: Compare;

  beforeEach(async () => {
    backend = new FakeBackend();
    editor = new FakeEditor();
    dialogs = fakeDialogs();
    view = new FakeView();
    clipboardText = "";
    app = new App({
      backend,
      dialogs,
      editor,
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    editor.onChange = (id) => app.onTextChanged(id);
    compare = new Compare({
      app,
      editor,
      backend,
      dialogs,
      clipboard: {
        readText: () => Promise.resolve(clipboardText),
        writeText: () => Promise.resolve(),
      },
      view,
    });
    await app.start();
  });

  async function openFile(path: string, text: string): Promise<string> {
    backend.touch(path, text);
    await app.openPath(path);
    return app.activeTab?.id ?? "";
  }

  describe("compare with saved", () => {
    it("shows the saved file against the unsaved tab, which stays editable", async () => {
      const id = await openFile("/p/a.txt", "saved\r\ntext\r\n");
      editor.type(id, "edited\r\ntext\r\n");

      await compare.withSaved();

      expect(view.diff).toMatchObject({
        fileName: "a.txt",
        left: { title: "a.txt (saved)", text: "saved\ntext\n", editable: false },
        right: { title: "a.txt (current)", text: "edited\ntext\n", editable: true },
      });
    });

    it("applies edits made in the diff view back to the tab", async () => {
      const id = await openFile("/p/a.txt", "one\n");
      editor.type(id, "two\n");
      view.answerDiff = (r) => ({ left: r.left.text, right: "one\n" });

      await compare.withSaved();

      expect(editor.editText).toHaveBeenCalledWith(id, "one\n");
    });

    it("leaves the tab alone when nothing was edited", async () => {
      await openFile("/p/a.txt", "one\n");
      await compare.withSaved();
      expect(editor.editText).not.toHaveBeenCalled();
    });

    it("explains that an Untitled tab has no saved version", async () => {
      await compare.withSaved();
      expect(view.diff).toBeNull();
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining("never been saved"));
    });
  });

  it("compares with the last Git commit", async () => {
    await openFile("/repo/a.txt", "now\n");
    backend.gitHeadVersion.mockResolvedValue("then\n");
    await compare.withLastCommit();
    expect(backend.gitHeadVersion).toHaveBeenCalledWith("/repo/a.txt");
    expect(view.diff?.left).toMatchObject({ title: "a.txt (last commit)", text: "then\n" });
  });

  it("reports files outside a Git repository", async () => {
    await openFile("/p/a.txt", "x");
    await compare.withLastCommit();
    expect(view.diff).toBeNull();
    expect(dialogs.showError).toHaveBeenCalledWith("/p/a.txt is not in a Git repository");
  });

  it("compares with the clipboard, even in an Untitled tab", async () => {
    editor.type(app.activeTab?.id ?? "", "draft");
    clipboardText = "copied";
    await compare.withClipboard();
    expect(view.diff).toMatchObject({
      left: { text: "draft", editable: true },
      right: { title: "Clipboard", text: "copied", editable: false },
    });
  });

  it("compares with a chosen file", async () => {
    await openFile("/p/a.txt", "a");
    backend.touch("/p/b.txt", "b");
    dialogs.pickFile.mockResolvedValue("/p/b.txt");
    await compare.withFile();
    expect(view.diff?.right).toMatchObject({ title: "b.txt", text: "b" });
  });

  it("does not start a second comparison while one is open", async () => {
    await openFile("/p/a.txt", "a");
    view.isOpen = true;
    await compare.withSaved();
    expect(view.diff).toBeNull();
  });

  describe("selection and clipboard", () => {
    it("compares only the selected text with the clipboard", async () => {
      const id = await openFile("/p/a.txt", "one\ntwo\nthree\n");
      editor.selections.set(id, { from: 4, to: 8 });
      clipboardText = "TWO\r\n";

      await compare.withClipboard();

      expect(view.diff).toMatchObject({
        left: { title: "a.txt (selection)", text: "two\n", editable: true },
        right: { title: "Clipboard", text: "TWO\n" },
      });
    });

    it("puts edits of the selection back in its place", async () => {
      const id = await openFile("/p/a.txt", "one\ntwo\nthree\n");
      editor.selections.set(id, { from: 4, to: 8 });
      view.answerDiff = (r) => ({ left: "TWO\n", right: r.right.text });

      await compare.withClipboard();

      expect(editor.replaceRange).toHaveBeenCalledWith(id, 4, 8, "TWO\n");
      expect(editor.getText(id)).toBe("one\nTWO\nthree\n");
    });

    it("compares a file that is not open with the clipboard", async () => {
      backend.touch("/p/b.txt", "file");
      clipboardText = "clip";
      await compare.fileWithClipboard("/p/b.txt");
      expect(view.diff).toMatchObject({
        left: { title: "b.txt", text: "file", editable: true },
        right: { text: "clip", editable: false },
      });
      expect(app.openTabs.map((tab) => tab.path)).not.toContain("/p/b.txt");
    });

    it("opens the file in a tab when it was edited in the diff", async () => {
      backend.touch("/p/b.txt", "file");
      view.answerDiff = (r) => ({ left: "changed", right: r.right.text });
      await compare.fileWithClipboard("/p/b.txt");
      const tab = app.openTabs.find((t) => t.path === "/p/b.txt");
      expect(tab && editor.getText(tab.id)).toBe("changed");
      // Unsaved: the file itself is untouched.
      expect(backend.files.get("/p/b.txt")?.content).toBe("file");
    });
  });

  describe("comparing files", () => {
    it("compares two files, using the text of open tabs", async () => {
      const id = await openFile("/p/a.txt", "saved");
      editor.type(id, "unsaved");
      backend.touch("/p/b.txt", "b");

      await compare.files(["/p/a.txt", "/p/b.txt"]);

      expect(view.diff).toMatchObject({
        title: "a.txt ↔ b.txt",
        left: { text: "unsaved", editable: true },
        right: { text: "b", editable: true },
      });
    });

    it("applies edits to whichever side changed", async () => {
      backend.touch("/p/a.txt", "a");
      backend.touch("/p/b.txt", "b");
      view.answerDiff = () => ({ left: "a", right: "a" });

      await compare.files(["/p/a.txt", "/p/b.txt"]);

      expect(app.openTabs.map((tab) => tab.path)).toEqual(["/p/b.txt"]);
      expect(editor.editText).toHaveBeenCalledOnce();
    });

    it("compares three files side by side", async () => {
      for (const name of ["x", "y", "z"]) backend.touch(`/p/${name}`, name);
      await compare.files(["/p/x", "/p/y", "/p/z"]);
      expect(view.diff3?.panes.map((pane) => pane.text)).toEqual(["x", "y", "z"]);
    });

    it("compares a file with the active tab", async () => {
      const id = await openFile("/p/a.txt", "mine");
      backend.touch("/p/b.txt", "other");
      await compare.fileWithActiveTab("/p/b.txt");
      expect(view.diff).toMatchObject({
        left: { title: "b.txt", text: "other", editable: false },
        right: { text: "mine", editable: true },
      });
      expect(app.activeTab?.id).toBe(id);
    });

    it("stops if a file cannot be read", async () => {
      backend.touch("/p/a.txt", "a");
      await compare.files(["/p/a.txt", "/p/gone.txt"]);
      expect(view.diff).toBeNull();
      expect(dialogs.showError).toHaveBeenCalled();
    });
  });

  describe("comparing folders", () => {
    it("lists the comparison and opens a file pair, a missing side being empty", async () => {
      backend.compareFolders.mockResolvedValue({
        files: [
          { path: "src/a.txt", groups: [0, 1] },
          { path: "new.txt", groups: [null, 0] },
        ],
        truncated: false,
      });
      backend.touch("/x/left/src/a.txt", "old");
      backend.touch("/x/right/src/a.txt", "new");
      backend.touch("/x/right/new.txt", "added");
      const opened: (DiffRequest | null)[] = [];
      view.browseFolders = async (request) => {
        await request.open({ path: "src/a.txt", groups: [0, 1] });
        opened.push(view.diff);
        await request.open({ path: "new.txt", groups: [null, 0] });
        opened.push(view.diff);
      };

      await compare.folders(["/x/left", "/x/right"]);

      expect(backend.compareFolders).toHaveBeenCalledWith(["/x/left", "/x/right"]);
      expect(view.folders?.names).toEqual(["left", "right"]);
      expect(opened[0]).toMatchObject({
        left: { title: "left/src/a.txt", text: "old", editable: true },
        right: { title: "right/src/a.txt", text: "new" },
      });
      expect(opened[1]).toMatchObject({
        left: { title: "left: (missing)", text: "", editable: false },
        right: { text: "added" },
      });
    });

    it("reports folders that cannot be compared", async () => {
      backend.compareFolders.mockRejectedValue(new Error("not a folder"));
      await compare.folders(["/a", "/b"]);
      expect(view.folders).toBeNull();
      expect(dialogs.showError).toHaveBeenCalledWith("not a folder");
    });
  });

  describe("file against its last commit", () => {
    it("shows the committed text read-only against the file, which can be edited", async () => {
      backend.touch("/p/a.txt", "now\n");
      backend.gitBaseText.mockResolvedValue("then\n");

      await compare.fileWithLastCommit("/p/a.txt");

      expect(view.diff).toMatchObject({
        left: { title: "a.txt (last commit)", text: "then\n", editable: false },
        right: { text: "now\n", editable: true },
      });
    });

    it("compares a new file with nothing", async () => {
      backend.touch("/p/new.txt", "all new\n");
      await compare.fileWithLastCommit("/p/new.txt");
      expect(view.diff?.left.text).toBe("");
    });

    it("puts edits into the file's tab", async () => {
      backend.touch("/p/a.txt", "now\n");
      backend.gitBaseText.mockResolvedValue("then\n");
      view.answerDiff = (r) => ({ left: r.left.text, right: "then\n" });
      await compare.fileWithLastCommit("/p/a.txt");
      const tab = app.openTabs.find((t) => t.path === "/p/a.txt");
      expect(tab && editor.getText(tab.id)).toBe("then\n");
    });
  });

  describe("two versions from history", () => {
    it("shows two old versions read-only", async () => {
      await compare.versions({
        fileName: "a.txt",
        left: { title: "a.txt @ 111", text: "one\r\n" },
        right: { title: "a.txt @ 222", text: "two\n" },
      });
      expect(view.diff).toMatchObject({
        title: "a.txt @ 111 ↔ a.txt @ 222",
        fileName: "a.txt",
        left: { text: "one\n", editable: false },
        right: { text: "two\n", editable: false },
      });
    });

    it("shows an old version against the working file, whose edits go to its tab", async () => {
      backend.touch("/p/a.txt", "now\n");
      view.answerDiff = (r) => ({ left: r.left.text, right: "edited\n" });
      await compare.versions({
        fileName: "a.txt",
        left: { title: "a.txt @ 111", text: "then\n" },
        right: { path: "/p/a.txt" },
      });
      expect(view.diff?.right).toMatchObject({
        title: "a.txt (current)",
        text: "now\n",
        editable: true,
      });
      const tab = app.openTabs.find((t) => t.path === "/p/a.txt");
      expect(tab && editor.getText(tab.id)).toBe("edited\n");
    });

    it("uses the unsaved text of an open tab, and leaves it alone without edits", async () => {
      const id = await openFile("/p/a.txt", "saved\n");
      editor.type(id, "unsaved\n");
      await compare.versions({
        fileName: "a.txt",
        left: { title: "old", text: "then\n" },
        right: { path: "/p/a.txt" },
      });
      expect(view.diff?.right.text).toBe("unsaved\n");
      expect(editor.getText(id)).toBe("unsaved\n");
    });

    it("shows nothing when the working file cannot be read", async () => {
      await compare.versions({
        fileName: "gone.txt",
        left: { title: "old", text: "then\n" },
        right: { path: "/p/gone.txt" },
      });
      expect(view.diff).toBeNull();
    });
  });

  describe("resolving a file by path", () => {
    const conflicted = "top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\nend\n";

    it("opens it, applies the merge and saves it", async () => {
      backend.touch("/p/c.txt", conflicted);
      view.answerMerge = () => ({ applied: true, text: "top\nmine\nend\n" });

      expect(await compare.resolveFile("/p/c.txt")).toBe(true);

      expect(backend.files.get("/p/c.txt")?.content).toBe("top\nmine\nend\n");
    });

    it("saves nothing when the merge is cancelled", async () => {
      backend.touch("/p/c.txt", conflicted);
      expect(await compare.resolveFile("/p/c.txt")).toBe(false);
      expect(backend.files.get("/p/c.txt")?.content).toBe(conflicted);
    });
  });

  describe("resolve conflicts", () => {
    const conflicted = "top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\nend\n";

    it("opens the merge with both sides and applies the result as an edit", async () => {
      const id = await openFile("/p/c.txt", conflicted);
      view.answerMerge = () => ({ applied: true, text: "top\nmine\nend\n" });

      await compare.resolveConflicts();

      expect(view.merge).toMatchObject({
        local: { title: "HEAD", text: "top\nmine\nend\n" },
        remote: { title: "feature", text: "top\ntheirs\nend\n" },
        base: "top\nend\n",
      });
      expect(editor.editText).toHaveBeenCalledWith(id, "top\nmine\nend\n");
      expect(app.openTabs.length).toBe(1);
    });

    it("changes nothing when the merge is cancelled", async () => {
      await openFile("/p/c.txt", conflicted);
      await compare.resolveConflicts();
      expect(editor.editText).not.toHaveBeenCalled();
    });

    it("says so when the file has no conflict markers", async () => {
      await openFile("/p/a.txt", "clean\n");
      await compare.resolveConflicts();
      expect(view.merge).toBeNull();
      expect(dialogs.showInfo).toHaveBeenCalledWith('"a.txt" has no Git conflict markers.');
    });
  });

  describe("external requests", () => {
    it("shows a git difftool diff read-only and closes the window", async () => {
      backend.touch("/tmp/left", "L");
      backend.touch("/tmp/right", "R");
      await compare.handleExternal({ kind: "diff", id: 4, left: "/tmp/left", right: "/tmp/right" });

      expect(view.diff).toMatchObject({
        left: { text: "L", editable: false },
        right: { text: "R", editable: false },
      });
      expect(backend.finishExternalRequest).toHaveBeenCalledWith(4, true);
      expect(backend.closeWindow).toHaveBeenCalledOnce();
    });

    it("writes the merged file for git mergetool, keeping CRLF line endings", async () => {
      backend.touch("/m/local", "a\r\nmine\r\n");
      backend.touch("/m/base", "a\r\n");
      backend.touch("/m/remote", "a\r\ntheirs\r\n");
      view.answerMerge = () => ({ applied: true, text: "a\nmine\ntheirs\n" });

      await compare.handleExternal({
        kind: "merge",
        id: 9,
        local: "/m/local",
        base: "/m/base",
        remote: "/m/remote",
        merged: "/m/file.txt",
      });

      expect(view.merge).toMatchObject({ base: "a\n", local: { text: "a\nmine\n" } });
      expect(backend.files.get("/m/file.txt")?.content).toBe("a\r\nmine\r\ntheirs\r\n");
      expect(backend.finishExternalRequest).toHaveBeenCalledWith(9, true);
      expect(backend.closeWindow).toHaveBeenCalledOnce();
    });

    it("reports a cancelled merge without writing anything", async () => {
      backend.touch("/m/local", "x");
      backend.touch("/m/remote", "y");
      // No base: the file was added on both sides.
      await compare.handleExternal({
        kind: "merge",
        id: 2,
        local: "/m/local",
        base: "/m/missing-base",
        remote: "/m/remote",
        merged: "/m/out",
      });
      expect(view.merge?.base).toBe("");
      expect(backend.files.has("/m/out")).toBe(false);
      expect(backend.finishExternalRequest).toHaveBeenCalledWith(2, false);
    });

    it("still finishes the request when reading fails", async () => {
      const failing = vi.fn(() => Promise.reject(new Error("disk on fire")));
      backend.readFile = failing;
      await compare.handleExternal({ kind: "diff", id: 1, left: "/a", right: "/b" });
      expect(dialogs.showError).toHaveBeenCalledWith("disk on fire");
      expect(backend.finishExternalRequest).toHaveBeenCalledWith(1, false);
      expect(backend.closeWindow).toHaveBeenCalledOnce();
    });
  });
});
