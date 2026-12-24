import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./app";
import { DEFAULT_WORKSPACE } from "./core/types";
import type { TabView } from "./ports";
import { FakeBackend, FakeEditor, fakeDialogs, type FakeDialogs } from "./testing/fakes";

describe("App", () => {
  let backend: FakeBackend;
  let editor: FakeEditor;
  let dialogs: FakeDialogs;
  let rendered: { tabs: TabView[]; activeId: string | null };
  let title: string;
  let app: App;

  beforeEach(() => {
    backend = new FakeBackend();
    editor = new FakeEditor();
    dialogs = fakeDialogs();
    rendered = { tabs: [], activeId: null };
    title = "";
    let next = 0;
    app = new App(
      {
        backend,
        dialogs,
        editor,
        tabBar: { render: (tabs, activeId) => (rendered = { tabs, activeId }) },
        statusBar: { render: () => {} },
        window: { setTitle: (t) => (title = t) },
      },
      { persistDelayMs: 50, newId: () => `new${++next}` },
    );
    editor.onChange = (id) => app.onTextChanged(id);
  });

  const titles = () =>
    rendered.tabs.map(
      (tab) => `${tab.title}${tab.dirty ? "*" : ""}${tab.deleted ? " (deleted)" : ""}`,
    );
  const activeId = () => rendered.activeId ?? "";

  /** Starts with the given files open, the last one active. */
  async function startWith(...paths: string[]): Promise<void> {
    for (const path of paths) backend.touch(path, `contents of ${path}`);
    await app.start();
    for (const path of paths) await app.openPath(path);
  }

  describe("old versions", () => {
    const version = { root: "/p", rev: "a".repeat(40), path: "src/a.ts" };

    it("opens a read-only tab once, named after the file and commit", async () => {
      await app.start();
      app.openVersion(version, "then");
      const id = activeId();
      app.openVersion(version, "then");
      expect(titles()).toEqual(["a.ts @ aaaaaaa"]);
      expect(editor.readOnly.has(id)).toBe(true);
      expect(app.activeTab).toMatchObject({ path: null, readOnly: true });
      expect(app.isBlank).toBe(false);
    });

    it("is not saved over, but can be saved as a copy", async () => {
      await app.start();
      app.openVersion(version, "then");
      expect(await app.save()).toBe(false);
      expect(dialogs.pickSavePath).not.toHaveBeenCalled();

      dialogs.pickSavePath.mockResolvedValue("/p/copy.ts");
      expect(await app.saveAs()).toBe(true);
      expect(backend.files.get("/p/copy.ts")?.content).toBe("then");
      expect(titles()).toEqual(["a.ts @ aaaaaaa", "copy.ts"]);
    });

    it("is kept in the session and restored read-only", async () => {
      await app.start();
      app.openVersion(version, "then");
      await app.flush();
      expect(backend.manifests.at(-1)?.tabs[0]).toMatchObject({ path: null, version });

      backend.session = {
        tabs: [
          {
            id: "old",
            path: null,
            content: "then",
            dirty: false,
            diskModified: null,
            selection: null,
            scrollAnchor: null,
            version,
          },
        ],
        activeTabId: "old",
        workspace: { ...backend.session.workspace, folder: "/p" },
      };
      editor.readOnly.clear();
      await new App({
        backend,
        dialogs,
        editor,
        tabBar: { render: (tabs, active) => (rendered = { tabs, activeId: active }) },
        statusBar: { render: () => {} },
        window: { setTitle: () => {} },
      }).start();
      expect(titles()).toEqual(["a.ts @ aaaaaaa"]);
      expect(editor.readOnly.has("old")).toBe(true);
    });
  });

  describe("unsaved tab titles", () => {
    it("follow the first line of text, and redraw the tabs only when they change", async () => {
      await app.start();
      const id = activeId();
      editor.type(id, "Shopping");
      expect(titles()).toEqual(["Shopping*"]);
      const shown = rendered;
      editor.type(id, "Shopping\nmilk");
      expect(rendered).toBe(shown);
      editor.type(id, "Shopping list\nmilk");
      expect(titles()).toEqual(["Shopping list*"]);
      editor.type(id, "");
      expect(titles()).toEqual(["Untitled*"]);
    });

    it("read only the start of a long text", async () => {
      await app.start();
      const id = activeId();
      const getText = vi.spyOn(editor, "getText");
      editor.type(id, `${"x".repeat(30)}\n${"y".repeat(1_000_000)}`);
      expect(titles()).toEqual([`${"x".repeat(20)}...*`]);
      expect(getText).not.toHaveBeenCalled();
    });
  });

  describe("start", () => {
    it("opens one Untitled tab when there is no session", async () => {
      await app.start();
      expect(titles()).toEqual(["Untitled"]);
      expect(editor.shown).toBe("new1");
    });

    it("restores tabs, unsaved text, the active tab and the workspace", async () => {
      const workspace = {
        folder: "/p",
        sidebarVisible: true,
        sidebarView: "search" as const,
        sidebarWidth: 300,
        zoom: 0,
        markdownZoom: 0,
        markdownWidth: null,
      };
      backend.session = {
        activeTabId: "b",
        workspace,
        tabs: [
          {
            id: "a",
            path: "/p/a.txt",
            content: "A",
            dirty: false,
            selection: null,
            scrollAnchor: null,
            diskModified: 5,
          },
          {
            id: "b",
            path: null,
            content: "draft",
            dirty: true,
            selection: null,
            scrollAnchor: null,
            diskModified: null,
          },
        ],
      };
      expect(await app.start()).toEqual(workspace);
      expect(titles()).toEqual(["a.txt", "draft*"]);
      expect(activeId()).toBe("b");
      expect(editor.getText("b")).toBe("draft");
      expect(editor.fileNames.get("a")).toBe("a.txt");
      expect(title).toBe("• draft — p — Jot");
    });
  });

  describe("session persistence", () => {
    it("saves unsaved text, view state and workspace", async () => {
      await app.start();
      editor.type("new1", "hello");
      app.updateWorkspace({ folder: "/project", sidebarVisible: true });
      await app.flush();

      expect(backend.buffers.get("new1")).toBe("hello");
      expect(backend.lastManifest).toMatchObject({
        activeTabId: "new1",
        workspace: { folder: "/project", sidebarVisible: true, sidebarView: "files" },
        tabs: [
          {
            id: "new1",
            path: null,
            dirty: true,
            selection: { anchor: 0, head: 0 },
            scrollAnchor: 0,
            diskModified: null,
          },
        ],
      });
    });

    it("keeps each tab's cursor and scroll position across a restart", async () => {
      const view = { selection: { anchor: 120, head: 125 }, scrollAnchor: 80 };
      backend.session.tabs = [
        { id: "a", path: "/p/a.txt", content: "x", dirty: false, diskModified: 1, ...view },
      ];
      await app.start();
      expect(editor.views.get("a")).toEqual(view);

      app.onViewChanged();
      await app.flush();
      expect(backend.lastManifest?.tabs[0]).toMatchObject(view);
    });

    it("closing before start never overwrites the previous session", async () => {
      await app.flush();
      expect(backend.manifests).toEqual([]);
    });
  });

  describe("open", () => {
    it("opens files from the dialog, replacing a blank Untitled tab", async () => {
      backend.touch("/p/a.txt", "A");
      backend.touch("/p/b.txt", "B");
      dialogs.pickFilesToOpen.mockResolvedValue(["/p/a.txt", "/p/b.txt"]);
      await app.start();

      await app.openFiles();

      expect(titles()).toEqual(["a.txt", "b.txt"]);
      expect(editor.getText(activeId())).toBe("B");
    });

    it("keeps an Untitled tab that has text", async () => {
      backend.touch("/p/a.txt", "A");
      await app.start();
      editor.type("new1", "keep me");
      await app.openPath("/p/a.txt");
      expect(titles()).toEqual(["keep me*", "a.txt"]);
    });

    it("switches to a file that is already open", async () => {
      await startWith("/p/a.txt");
      app.newTab();
      await app.openPath("/p/a.txt");
      expect(titles()).toEqual(["a.txt", "Untitled"]);
      expect(activeId()).toBe(rendered.tabs[0]?.id);
    });

    it("selects a location, e.g. a search result", async () => {
      await startWith("/p/a.txt");
      await app.openPath("/p/a.txt", { line: 3, column: 4, length: 2 });
      expect(editor.revealed).toEqual([[activeId(), { line: 3, column: 4, length: 2 }]]);
    });

    it("reports files that cannot be read", async () => {
      await app.start();
      await app.openPath("/missing.txt");
      expect(dialogs.showError).toHaveBeenCalledWith("/missing.txt: not found");
      expect(titles()).toEqual(["Untitled"]);
    });
  });

  describe("save", () => {
    it("writes the file, marks the tab clean and notifies listeners", async () => {
      const saved: string[] = [];
      app.onFileSaved((path) => saved.push(path));
      await startWith("/p/a.txt");
      editor.type(activeId(), "A2");
      expect(titles()).toEqual(["a.txt*"]);

      expect(await app.save()).toBe(true);
      expect(backend.files.get("/p/a.txt")?.content).toBe("A2");
      expect(titles()).toEqual(["a.txt"]);
      expect(saved).toEqual(["/p/a.txt"]);
    });

    it("asks for a path for Untitled tabs and adopts it", async () => {
      dialogs.pickSavePath.mockResolvedValue("/p/new.md");
      await app.start();
      editor.type("new1", "# hi");

      await app.save();

      expect(backend.files.get("/p/new.md")?.content).toBe("# hi");
      expect(titles()).toEqual(["new.md"]);
      expect(editor.fileNames.get("new1")).toBe("new.md");
    });

    it("does nothing when the save dialog is cancelled", async () => {
      await app.start();
      editor.type("new1", "x");
      expect(await app.save()).toBe(false);
      expect(titles()).toEqual(["x*"]);
    });

    it("keeps the tab dirty if it changed while saving", async () => {
      await startWith("/p/a.txt");
      const id = activeId();
      editor.type(id, "first");
      const write = backend.writeFile.bind(backend);
      backend.writeFile = (path, contents) => {
        editor.type(id, "typed during save");
        return write(path, contents);
      };
      await app.save();
      expect(titles()).toEqual(["a.txt*"]);
    });

    it("save all writes every dirty file that has a path", async () => {
      await startWith("/p/a.txt", "/p/b.txt", "/p/c.txt");
      const [a, , c] = rendered.tabs.map((tab) => tab.id);
      editor.type(a ?? "", "A!");
      editor.type(c ?? "", "C!");
      app.newTab();
      editor.type(activeId(), "untitled stays unsaved");

      await app.saveAll();

      expect(backend.files.get("/p/a.txt")?.content).toBe("A!");
      expect(backend.files.get("/p/c.txt")?.content).toBe("C!");
      expect(titles()).toEqual(["a.txt", "b.txt", "c.txt", "untitled stays unsav...*"]);
      expect(dialogs.pickSavePath).not.toHaveBeenCalled();
    });
  });

  describe("changes on disk", () => {
    it("reloads a clean tab when its file changes", async () => {
      await startWith("/p/a.txt");
      backend.touch("/p/a.txt", "changed elsewhere");

      await app.checkDisk();

      expect(editor.getText(activeId())).toBe("changed elsewhere");
      expect(titles()).toEqual(["a.txt"]);
      expect(dialogs.confirmReload).not.toHaveBeenCalled();
    });

    it("ignores a touch that did not change the text", async () => {
      await startWith("/p/a.txt");
      backend.touch("/p/a.txt", "contents of /p/a.txt");
      await app.checkDisk();
      expect(editor.replaceText).not.toHaveBeenCalled();
    });

    it("asks before replacing unsaved changes, and can reload", async () => {
      await startWith("/p/a.txt");
      editor.type(activeId(), "my edit");
      backend.touch("/p/a.txt", "their edit");
      dialogs.confirmReload.mockResolvedValue(true);

      await app.checkDisk();

      expect(dialogs.confirmReload).toHaveBeenCalledWith("a.txt");
      expect(editor.getText(activeId())).toBe("their edit");
      expect(titles()).toEqual(["a.txt"]);
    });

    it("can keep the user's version, and does not ask again", async () => {
      await startWith("/p/a.txt");
      editor.type(activeId(), "my edit");
      backend.touch("/p/a.txt", "their edit");
      dialogs.confirmReload.mockResolvedValue(false);

      await app.checkDisk();
      await app.checkDisk();

      expect(dialogs.confirmReload).toHaveBeenCalledOnce();
      expect(editor.getText(activeId())).toBe("my edit");
      expect(titles()).toEqual(["a.txt*"]);
    });

    it("keeps a deleted file's text as unsaved changes", async () => {
      await startWith("/p/a.txt");
      backend.remove("/p/a.txt");

      await app.checkDisk();
      await app.flush();

      expect(titles()).toEqual(["a.txt* (deleted)"]);
      expect(backend.buffers.get(activeId())).toBe("contents of /p/a.txt");
    });

    it("clears the deleted state when the same file comes back", async () => {
      await startWith("/p/a.txt");
      backend.remove("/p/a.txt");
      await app.checkDisk();
      backend.touch("/p/a.txt", "contents of /p/a.txt");

      await app.checkDisk();

      expect(titles()).toEqual(["a.txt"]);
      expect(dialogs.confirmReload).not.toHaveBeenCalled();
    });

    it("does not report a file Jot itself just saved", async () => {
      await startWith("/p/a.txt");
      editor.type(activeId(), "mine");
      await app.save();
      await app.checkDisk();
      expect(editor.replaceText).not.toHaveBeenCalled();
      expect(titles()).toEqual(["a.txt"]);
    });
  });

  describe("close", () => {
    it("asks before discarding unsaved changes", async () => {
      await app.start();
      editor.type("new1", "precious");
      dialogs.confirmDiscard.mockResolvedValue(false);

      await app.closeTab();
      expect(titles()).toEqual(["precious*"]);

      dialogs.confirmDiscard.mockResolvedValue(true);
      await app.closeTab();
      expect(titles()).toEqual(["Untitled"]);
      expect(editor.getText(activeId())).toBe("");
    });

    it("closes clean tabs without asking", async () => {
      await app.start();
      app.newTab();
      await app.closeTab();
      expect(dialogs.confirmDiscard).not.toHaveBeenCalled();
      expect(rendered.tabs).toHaveLength(1);
    });
  });

  describe("folder windows", () => {
    const folderWorkspace = {
      folder: "/p",
      sidebarVisible: true,
      sidebarView: "files" as const,
      sidebarWidth: null,
      zoom: 0,
      markdownZoom: 0,
      markdownWidth: null,
    };

    it("start with no tab instead of an empty Untitled one", async () => {
      backend.session.workspace = folderWorkspace;
      await app.start();
      expect(titles()).toEqual([]);
      expect(app.hasTabs).toBe(false);
      expect(editor.shown).toBeNull();
    });

    it("drop a blank Untitled tab saved by an earlier version", async () => {
      backend.session = {
        workspace: folderWorkspace,
        activeTabId: "u",
        tabs: [
          {
            id: "u",
            path: null,
            content: "",
            dirty: false,
            diskModified: null,
            selection: null,
            scrollAnchor: null,
          },
          {
            id: "a",
            path: "/p/a.txt",
            content: "A",
            dirty: false,
            diskModified: null,
            selection: null,
            scrollAnchor: null,
          },
        ],
      };
      await app.start();
      expect(titles()).toEqual(["a.txt"]);
      expect(editor.shown).toBe("a");
    });

    it("stay empty when the last tab is closed", async () => {
      backend.session.workspace = folderWorkspace;
      backend.touch("/p/a.txt", "A");
      await app.start();
      await app.openPath("/p/a.txt");
      await app.closeTab();
      expect(titles()).toEqual([]);
      expect(editor.shown).toBeNull();
      await app.flush();
      expect(backend.lastManifest?.tabs).toEqual([]);
    });
  });

  describe("window", () => {
    it("is blank with only an empty Untitled tab and no folder", async () => {
      await app.start();
      expect(app.isBlank).toBe(true);
      editor.type("new1", "x");
      expect(app.isBlank).toBe(false);
    });

    it("is not blank with a folder or a file", async () => {
      await app.start();
      app.updateWorkspace({ folder: "/p" });
      expect(app.isBlank).toBe(false);

      app.updateWorkspace({ folder: null });
      backend.touch("/p/a.txt", "A");
      await app.openPath("/p/a.txt");
      expect(app.isBlank).toBe(false);
    });

    it("names the folder in the window title", async () => {
      backend.session.workspace = {
        folder: "/work/jot",
        sidebarVisible: true,
        sidebarView: "files",
        sidebarWidth: null,
        zoom: 0,
        markdownZoom: 0,
        markdownWidth: null,
      };
      await app.start();
      expect(title).toBe("jot — Jot");
    });
  });

  it("cycles through tabs and reports the active path", async () => {
    const active: (string | null)[] = [];
    app.onTabsChanged((path) => active.push(path));
    await startWith("/p/a.txt", "/p/b.txt");
    app.cycleTabs(1);
    expect(app.activePath).toBe("/p/a.txt");
    app.cycleTabs(-1);
    expect(app.activePath).toBe("/p/b.txt");
    expect(active.at(-1)).toBe("/p/b.txt");
  });
});

describe("files that are not plain UTF-8", () => {
  let backend: FakeBackend;
  let editor: FakeEditor;
  let app: App;

  beforeEach(async () => {
    backend = new FakeBackend();
    editor = new FakeEditor();
    app = new App({
      backend,
      editor,
      dialogs: fakeDialogs(),
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    editor.onChange = (id) => app.onTextChanged(id);
    await app.start();
  });

  const file = (encoding: string, content = "text") => ({ content, modified: 1, encoding });

  it("are saved as they were read, and remembered in the session", async () => {
    backend.files.set("/a", file("windows-1251"));
    const write = vi.spyOn(backend, "writeFile");
    await app.openPath("/a");
    await app.save();
    expect(write).toHaveBeenLastCalledWith("/a", "text", { encoding: "windows-1251", bom: false });
    await app.flush();
    expect(backend.manifests.at(-1)?.tabs.at(-1)?.encoding).toBe("windows-1251");
  });

  it("open in the hex editor when binary, and switch back to text", async () => {
    backend.files.set("/b", file("binary", "\0\x01"));
    await app.openPath("/b");
    const id = app.activeTab?.id ?? "";
    expect(editor.binary.has(id)).toBe(true);
    expect(app.activeTab?.fileName).toBeNull();
    backend.files.set("/b", file("UTF-8"));
    await app.reopen("UTF-8");
    expect(editor.binary.has(id)).toBe(false);
    expect(app.activeFormat?.encoding).toBe("UTF-8");
  });

  it("can be read as text even when they are bytes", async () => {
    backend.files.set("/d", file("binary", "\0\x01"));
    await app.openPath("/d");
    await app.reopenAsText();
    expect(editor.binary.has(app.activeTab?.id ?? "")).toBe(false);
    expect(app.activeFormat?.encoding).toBe("UTF-8");
  });

  it("keep their encoding if saving in another fails", async () => {
    backend.files.set("/c", file("UTF-8"));
    await app.openPath("/c");
    backend.writeFile = () => Promise.reject(new Error("no such character"));
    await app.saveWithEncoding({ encoding: "windows-1251", bom: false });
    expect(app.activeFormat?.encoding).toBe("UTF-8");
  });
});

describe("a session with two panes", () => {
  it("is restored and saved as it was", async () => {
    const backend = new FakeBackend();
    const editor = new FakeEditor();
    const app = new App({
      backend,
      editor,
      dialogs: fakeDialogs(),
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    const tab = (id: string, pane?: 1) => ({
      id,
      path: null,
      content: id,
      dirty: true,
      diskModified: null,
      selection: null,
      scrollAnchor: null,
      ...(pane && { pane }),
    });
    backend.restoreSession = () =>
      Promise.resolve({
        tabs: [tab("a"), tab("b", 1), tab("c", 1)],
        activeTabId: "c",
        otherActiveTabId: "a",
        workspace: DEFAULT_WORKSPACE,
      });

    await app.start();
    await app.flush();

    const saved = backend.manifests.at(-1);
    expect(saved?.tabs.map((t) => [t.id, t.pane])).toEqual([
      ["a", undefined],
      ["b", 1],
      ["c", 1],
    ]);
    expect([saved?.activeTabId, saved?.otherActiveTabId]).toEqual(["c", "a"]);
  });
});

describe("split view", () => {
  const setup = async () => {
    const backend = new FakeBackend();
    const editor = new FakeEditor();
    let next = 0;
    const app = new App(
      {
        backend,
        editor,
        dialogs: fakeDialogs(),
        tabBar: { render: () => {} },
        statusBar: { render: () => {} },
        window: { setTitle: () => {} },
      },
      { newId: () => `t${++next}` },
    );
    await app.start();
    return { app, editor };
  };

  it("gives the only tab's split a new tab, and closing it unsplits", async () => {
    const { app, editor } = await setup();
    app.split(false);
    expect(editor.panes).toEqual([["t1"], ["t2"]]);
    expect([app.focusedPane, app.activeTab?.id]).toEqual([1, "t2"]);
    await app.closeTab();
    expect(editor.panes).toEqual([["t1"], []]);
    expect([app.focusedPane, app.activeTab?.id]).toEqual([0, "t1"]);
  });

  it("takes the active tab across, moves the focus and turns the split", async () => {
    const { app, editor } = await setup();
    app.newTab();
    app.split(false);
    expect(editor.panes).toEqual([["t1"], ["t2"]]);
    app.focusOtherPane();
    expect(editor.shown).toBe("t1");
    app.split(true);
    expect(app.workspace.splitDown).toBe(true);
    expect(editor.panes).toEqual([["t1"], ["t2"]]);
    app.moveToOtherPane();
    expect(editor.panes).toEqual([["t2", "t1"], []]);
  });
});

describe("a restored pair of views", () => {
  const restore = async (second: string) => {
    const backend = new FakeBackend();
    const editor = new FakeEditor();
    const app = new App({
      backend,
      editor,
      dialogs: fakeDialogs(),
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    const tab = (id: string, content: string) => ({
      id,
      path: null,
      content,
      dirty: true,
      diskModified: null,
      selection: null,
      scrollAnchor: null,
    });
    backend.restoreSession = () =>
      Promise.resolve({
        tabs: [tab("a", "text"), { ...tab("b", second), pane: 1, linkedTo: "a" }],
        activeTabId: "a",
        workspace: DEFAULT_WORKSPACE,
      });
    await app.start();
    return { app, editor };
  };

  it("is joined again when the texts agree", async () => {
    const { editor } = await restore("text");
    expect([...editor.links]).toEqual([["b", "a"]]);
  });

  it("stays two tabs when they differ, so that neither text is lost", async () => {
    const { app, editor } = await restore("other text");
    expect(editor.links.size).toBe(0);
    expect(app.openTabs.map((tab) => editor.getText(tab.id))).toEqual(["text", "other text"]);
  });
});

describe("the outline view in a session", () => {
  it("is saved so that older versions can still read it", async () => {
    const backend = new FakeBackend();
    const app = new App({
      backend,
      editor: new FakeEditor(),
      dialogs: fakeDialogs(),
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    backend.restoreSession = () =>
      Promise.resolve({
        tabs: [],
        activeTabId: null,
        workspace: { ...DEFAULT_WORKSPACE, sidebarOutline: true },
      });
    expect((await app.start()).sidebarView).toBe("outline");
    await app.flush();
    expect(backend.manifests.at(-1)?.workspace).toMatchObject({
      sidebarView: "files",
      sidebarOutline: true,
    });
  });
});
