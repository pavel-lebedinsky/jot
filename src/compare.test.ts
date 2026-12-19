import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./app";
import {
  Compare,
  type CompareViewPort,
  type DiffRequest,
  type DiffResult,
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
      clipboard: { readText: () => Promise.resolve(clipboardText) },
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
