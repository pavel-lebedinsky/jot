import { beforeEach, describe, expect, it } from "vitest";

import { App } from "./app";
import {
  FakeBackend,
  FakeEditor,
  FakePicker,
  FakeSidebar,
  fakeDialogs,
  type FakeDialogs,
} from "./testing/fakes";
import { Workspace } from "./workspace";

describe("Workspace", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let sidebar: FakeSidebar;
  let picker: FakePicker;
  let editor: FakeEditor;
  let app: App;
  let workspace: Workspace;

  beforeEach(async () => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    sidebar = new FakeSidebar();
    picker = new FakePicker();
    editor = new FakeEditor();
    app = new App({
      backend,
      dialogs,
      editor,
      tabBar: { render: () => {} },
      statusBar: { render: () => {} },
      window: { setTitle: () => {} },
    });
    workspace = new Workspace({ app, backend, dialogs, sidebar, picker });
    editor.onChange = (id) => app.onTextChanged(id);
    await app.start();
  });

  describe("new file", () => {
    it("creates the named empty file in the folder, refreshes the tree and opens it", async () => {
      picker.typed = ["  notes.md "];
      await workspace.newFile("/project/src");
      expect(backend.files.get("/project/src/notes.md")?.content).toBe("");
      expect(sidebar.expandedDirs).toEqual(["/project/src"]);
      expect(app.activeTab?.path).toBe("/project/src/notes.md");
    });

    it("creates a folder, shows it and opens no tab", async () => {
      picker.typed = ["docs", "docs"];
      const tabs = app.openTabs.length;
      await workspace.newFolder("/project");
      expect(backend.dirs.has("/project/docs")).toBe(true);
      expect(sidebar.expandedDirs).toEqual(["/project"]);
      expect(app.openTabs).toHaveLength(tabs);
      // A second one of the same name is refused.
      await workspace.newFolder("/project");
      expect(sidebar.expandedDirs).toEqual(["/project"]);
    });

    it("does nothing when the name is cancelled or empty", async () => {
      await workspace.newFile("/project");
      picker.typed = ["  "];
      await workspace.newFile("/project");
      expect(backend.files.size).toBe(0);
    });

    it("refuses names with slashes and names that already exist", async () => {
      backend.touch("/project/a.txt", "mine");
      picker.typed = ["sub/a.txt", "a.txt"];
      await workspace.newFile("/project");
      await workspace.newFile("/project");
      expect(dialogs.showError).toHaveBeenCalledTimes(2);
      expect(backend.files.get("/project/a.txt")?.content).toBe("mine");
    });
  });

  it("opens a chosen folder in a window, reusing this one while it is blank", async () => {
    dialogs.pickFolder.mockResolvedValue("/project");
    await workspace.openFolder();
    expect(backend.openFolder).toHaveBeenLastCalledWith("/project", true);

    editor.type(app.openTabs[0]?.id ?? "", "some text");
    await workspace.openFolder("/other");
    expect(backend.openFolder).toHaveBeenLastCalledWith("/other", false);
  });

  it("does nothing when the folder dialog is cancelled", async () => {
    await workspace.openFolder();
    expect(backend.openFolder).not.toHaveBeenCalled();
  });

  it("closes the folder through the backend after saving the session", async () => {
    await workspace.closeFolder();
    expect(backend.closeFolder).not.toHaveBeenCalled();

    app.updateWorkspace({ folder: "/project" });
    await workspace.closeFolder();
    expect(backend.closeFolder).toHaveBeenCalledOnce();
    expect(backend.lastManifest?.workspace.folder).toBe("/project");
  });

  it("toggles the sidebar and remembers it", async () => {
    app.updateWorkspace({ folder: "/project" });
    await workspace.toggleSidebar();
    expect(sidebar.visible).toBe(true);
    expect(app.workspace.sidebarVisible).toBe(true);
    await workspace.toggleSidebar();
    expect(sidebar.visible).toBe(false);
  });

  describe("without a folder", () => {
    it("has no sidebar, even if the session says it was visible", () => {
      app.updateWorkspace({ sidebarVisible: true });
      workspace.restore();
      expect(sidebar).toMatchObject({ folder: null, visible: false });
    });

    it.each([
      ["toggle sidebar", () => workspace.toggleSidebar()],
      ["show files", () => workspace.setSidebarView("files")],
      ["find in files", () => workspace.findInFiles()],
    ])("%s offers to open a folder instead", async (_, command) => {
      dialogs.pickFolder.mockResolvedValue("/chosen");
      await command();
      expect(dialogs.pickFolder).toHaveBeenCalledOnce();
      expect(backend.openFolder).toHaveBeenCalledWith("/chosen", true);
      expect(sidebar.visible).toBe(false);
      expect(app.workspace.sidebarVisible).toBe(false);
    });

    it("does nothing more when the folder dialog is cancelled", async () => {
      await workspace.toggleSidebar();
      expect(backend.openFolder).not.toHaveBeenCalled();
      expect(sidebar.visible).toBe(false);
    });
  });

  describe("sidebar layout", () => {
    beforeEach(() => {
      app.updateWorkspace({ folder: "/project" });
    });

    it("activity buttons show a view, and collapse it when it is already shown", async () => {
      await workspace.activateView("files");
      expect(sidebar).toMatchObject({ visible: true, view: "files" });
      await workspace.activateView("search");
      expect(sidebar).toMatchObject({ visible: true, view: "search" });
      await workspace.activateView("search");
      expect(sidebar.visible).toBe(false);
      expect(app.workspace.sidebarVisible).toBe(false);
    });

    it("remembers a dragged width within limits", () => {
      workspace.resizeSidebar(333.4, 1200);
      expect(app.workspace.sidebarWidth).toBe(333);
      expect(sidebar.width).toBe(333);
      workspace.resizeSidebar(5000, 1200);
      expect(app.workspace.sidebarWidth).toBe(720);
    });

    it("collapses when dragged very narrow, keeping the previous width", () => {
      workspace.setSidebarVisible(true);
      workspace.resizeSidebar(300, 1200);
      workspace.resizeSidebar(40, 1200);
      expect(sidebar.visible).toBe(false);
      expect(app.workspace.sidebarWidth).toBe(300);
      expect(sidebar.width).toBe(300);
    });

    it("resets to the default width", () => {
      workspace.resizeSidebar(400, 1200);
      workspace.resetSidebarWidth();
      expect(app.workspace.sidebarWidth).toBeNull();
      expect(sidebar.width).toBeNull();
    });

    it("restores the width from the session", () => {
      app.updateWorkspace({ sidebarWidth: 410 });
      workspace.restore();
      expect(sidebar.width).toBe(410);
    });
  });

  it("find in files shows the search view", async () => {
    app.updateWorkspace({ folder: "/project" });
    await workspace.findInFiles();
    expect(sidebar).toMatchObject({ visible: true, view: "search" });
    expect(app.workspace.sidebarView).toBe("search");
  });

  it("only searches when a folder is open", async () => {
    const query = { pattern: "x", caseSensitive: false, regex: false, wholeWord: false };
    expect((await workspace.search(query)).matchCount).toBe(0);
    expect(backend.searchFiles).not.toHaveBeenCalled();

    app.updateWorkspace({ folder: "/project" });
    await workspace.search(query);
    expect(backend.searchFiles).toHaveBeenCalledWith("/project", query);
  });

  describe("quick open", () => {
    beforeEach(async () => {
      backend.folderFiles = ["README.md", "src/app.ts", "src/main.ts"];
      backend.touch("/project/src/app.ts", "app");
      app.updateWorkspace({ folder: "/project" });
      await app.openPath("/project/src/app.ts");
    });

    it("offers open tabs first, then folder files that are not open", async () => {
      await workspace.quickOpen();
      expect(picker.offered.map((item) => [item.label, item.detail])).toEqual([
        ["app.ts", "/project/src/app.ts"],
        ["README.md", ""],
        ["main.ts", "src"],
      ]);
    });

    it("opens the picked file", async () => {
      backend.touch("/project/src/main.ts", "main");
      picker.choose = (items) => items.find((item) => item.label === "main.ts")?.value;
      await workspace.quickOpen();
      expect(app.activePath).toBe("/project/src/main.ts");
    });

    it("switches to a picked open tab", async () => {
      app.newTab();
      picker.choose = (items) => items[0]?.value;
      await workspace.quickOpen();
      expect(app.activePath).toBe("/project/src/app.ts");
    });
  });

  it("opens folders and files handed over from outside", async () => {
    backend.dirs.add("/elsewhere");
    backend.touch("/notes.txt", "n");
    await workspace.openExternal(["/elsewhere", "/notes.txt"]);
    expect(backend.openFolder).toHaveBeenCalledWith("/elsewhere", true);
    expect(app.activePath).toBe("/notes.txt");
  });

  it("restores the sidebar from the session", () => {
    app.updateWorkspace({ folder: "/p", sidebarVisible: true, sidebarView: "search" });
    workspace.restore();
    expect(sidebar).toMatchObject({ folder: "/p", visible: true, view: "search" });
  });
});
