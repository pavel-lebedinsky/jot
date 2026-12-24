import type { InsertKind } from "./ports";
// Composition root: builds the real adapters and wires them into the
// controllers.

import "./styles.css";

import { App } from "./app";
import { Branches } from "./branches";
import { Changes } from "./changes";
import { Commit } from "./commit";
import { History } from "./history";
import { Markdown, type MarkdownPane } from "./markdown";
import { Remote } from "./remote";
import { Git } from "./git";
import { Compare } from "./compare";
import type { Settings } from "./core/settings";
import { isCommandId } from "./commands";
import { createCommandHandlers } from "./handlers";
import {
  announceSettingsChanged,
  onDropPaths,
  onGitAskpass,
  onGitProgress,
  onFlushRequested,
  onMenuAction,
  onOpenPaths,
  onSettingsChanged,
  onWindowFocused,
} from "./platform/events";
import type { Blame } from "./core/types";
import { GitContext } from "./gitcontext";
import { type GitMenuActions, commitMenu, editorMenu, treeMenu } from "./menus";
import {
  tauriBackend,
  tauriClipboard,
  tauriContextMenu,
  tauriDialogs,
  tauriWindow,
  localDrafts,
} from "./platform/tauri";
import { Preferences } from "./preferences";
import { CommitView } from "./ui/commitview";
import { EditorHost } from "./ui/editor";
import { Picker } from "./ui/picker";
import { BLOCK_STYLES, MarkdownBar } from "./ui/markdownbar";
import { PreviewView } from "./ui/previewview";
import { Sidebar } from "./ui/sidebar";
import { Formats } from "./formats";
import { useKeymap } from "./core/keymaps";
import { labelShortcuts } from "./ui/shortcutlabels";
import { Outline } from "./outline";
import { Replace } from "./replace";
import { StatusBar } from "./ui/statusbar";
import { CompareView } from "./ui/compareview";
import { PanesView } from "./ui/panes";
import { SplitEditor } from "./ui/spliteditor";
import { PaneTabBars, TabBar } from "./ui/tabbar";
import { Workspace } from "./workspace";

/** How often open files are compared with the disk while Jot is focused. */
const DISK_CHECK_INTERVAL_MS = 2000;

function inPane(pane: 0 | 1, selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-pane="${pane}"] ${selector}`);
  if (!found) throw new Error(`missing ${selector} of pane ${pane} in index.html`);
  return found;
}

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id} in index.html`);
  return found;
}

async function main(): Promise<void> {
  const backend = tauriBackend;
  const dialogs = tauriDialogs;

  const editorIn = (pane: 0 | 1) =>
    new EditorHost(inPane(pane, ".editor"), {
      onTextChanged: (id) => app.onTextChanged(id),
      onEdit: (id, changes, userEvent) => editor.edited(id, changes, userEvent),
      onHistory: (id, redo) => editor.history(id, redo),
      onViewChanged: () => {
        app.onViewChanged();
        markdown.selectionChanged();
        outline.schedule();
      },
      onZoom: (steps) => markdown.zoomBy(steps),
      markdown: {
        openLink: (href) => void markdown.openLink(href),
        loadImage: (src) => markdown.loadImage(src, pane),
        ask: (placeholder, initial) => picker.ask({ placeholder, initial, allowEmpty: true }),
        onSelection: () => markdown.selectionChanged(),
      },
      onShowChanges: () => void compare.withLastCommit(),
      onBlameRequest: async (id: string, text: string): Promise<Blame | null> => {
        const path: string | null | undefined = app.openTabs.find((tab) => tab.id === id)?.path;
        return path ? backend.gitBlame(path, text) : null;
      },
      onShowCommit: (hash) => void history.showCommitByHash(hash),
    });
  const editor = new SplitEditor([editorIn(0), editorIn(1)]);
  const statusBar = new StatusBar(element("status"), {
    onBranchClick: () => void branches.showPopup(),
    onProgressClick: () => void remote.cancel(),
    onViewClick: (view) => void formats.show(view),
    onEncodingClick: () =>
      void tauriContextMenu.show([
        { label: "Reopen with Encoding…", action: () => void formats.reopen() },
        { label: "Save with Encoding…", action: () => void formats.save() },
        { label: "Toggle Hex Editor", action: () => void formats.toggleHex() },
      ]),
  });
  const tabBarIn = (pane: 0 | 1): TabBar =>
    new TabBar(
      inPane(pane, ".tabs"),
      {
        onSelect: (id) => app.selectTab(id),
        onDrop: (id, to, before) => app.dropTab(id, to, before),
        onClose: (id) => void app.closeTab(id),
        onNew: () => {
          app.focusPane(pane);
          app.newTab();
        },
      },
      tauriContextMenu,
    );
  const app = new App({
    backend,
    dialogs,
    editor,
    tabBar: new PaneTabBars([tabBarIn(0), tabBarIn(1)]),
    panes: new PanesView(element("panes"), element("divider"), {
      onFocus: (pane) => app.focusPane(pane),
      onResize: (share) => app.resizePanes(share),
    }),
    statusBar,
    window: tauriWindow,
  });

  const preferences = new Preferences({
    backend,
    dialogs,
    target: {
      applySettings(settings: Readonly<Settings>) {
        document.documentElement.dataset.theme = settings.theme;
        const { shortcuts } = useKeymap(settings.keymap, settings.keys);
        void backend
          .setShortcuts(shortcuts)
          .catch((error: unknown) => console.error("cannot set the shortcuts", error));
        labelShortcuts(document);
        editor.applySettings(settings);
      },
    },
    onWritten: () => void announceSettingsChanged(),
  });

  const markdownIn = (pane: 0 | 1): MarkdownPane => ({
    preview: new PreviewView(inPane(pane, ".preview"), {
      openLink: (href) => void markdown.openLink(href),
      loadImage: (src) => markdown.loadImage(src, pane),
      onZoom: (steps) => markdown.zoomBy(steps),
      onHidden: () => editor.focus(),
    }),
    bar: new MarkdownBar(inPane(pane, ".markdownbar"), {
      onMode: (mode) => markdown.setMode(mode),
      onZoom: (steps) => markdown.zoomBy(steps),
      onZoomReset: () => markdown.zoomReset(),
      onWidth: (width) => markdown.setWidth(width),
      onWidthDone: () => editor.focus(),
      onFormat: (action) => markdown.format(action),
      onLink: () => void markdown.editLink(),
      onInsertMenu: (inCell) => {
        const insert = (what: InsertKind) => () => markdown.format({ kind: "insert", what });
        void tauriContextMenu.show([
          { label: "Image…", action: () => void markdown.insertImage() },
          // A table cell takes no blocks.
          ...(inCell
            ? []
            : [
                { label: "Table", action: insert("table") },
                { label: "Code Block", action: insert("code") },
                { label: "Divider", action: insert("rule") },
              ]),
        ]);
      },
      onStyleMenu: (current) =>
        void tauriContextMenu.show(
          BLOCK_STYLES.map(([style, label]) => ({
            label,
            checked: style === current,
            action: () => markdown.format({ kind: "block", style }),
          })),
        ),
    }),
  });
  const markdown: Markdown = new Markdown({
    app,
    editor,
    backend,
    dialogs,
    panes: [markdownIn(0), markdownIn(1)],
    picker: { ask: (options) => picker.ask(options) },
    fontSize: () => preferences.settings.fontSize,
    setScale: (scale) =>
      document.documentElement.style.setProperty("--markdown-scale", String(scale)),
    setPageWidth: (width) => document.documentElement.style.setProperty("--markdown-width", width),
  });

  const picker = new Picker(document.body, () => editor.focus());
  const repo = new GitContext();
  const gitActions: GitMenuActions = repo.menuActions({
    showHistory: (path, scope) => void history.pathHistory(path, scope),
    compareWithLastCommit: (path) => void compare.fileWithLastCommit(path),
    compareWithBranch: (path) => void history.compareWithBranch(path),
    annotate: () => editor.toggleBlame(),
    resolve: (relative) => void commit.resolve(relative),
    commit: (relatives) => {
      commit.focusOn(relatives);
      void workspace.setSidebarView("commit", true);
    },
    add: (relatives) => void commit.add(relatives),
    rollback: (relatives) => void commit.rollbackUnder(relatives),
  });
  /** An absolute path from a repository-relative one. */
  const absolute = (relative: string): string => repo.absolute(relative) ?? relative;
  const commitView = new CommitView({
    toggle: (path) => commit.toggle(path),
    toggleGroup: (group) => commit.toggleGroup(group),
    setMessage: (message) => commit.setMessage(message),
    setAmend: (amend) => void commit.setAmend(amend),
    commit: () => void commit.commit(),
    showDiff: (path) => void commit.showDiff(path),
    resolve: (path) => void commit.resolve(path),
    open: (path) => void commit.open(path),
    showContextMenu: (selection) => {
      const items = commitMenu(selection, {
        showDiff: (path) => void commit.showDiff(path),
        open: (path) => void commit.open(path),
        resolve: (path) => void commit.resolve(path),
        markResolved: (path) => void commit.markResolved(path),
        rollback: (paths) => void commit.rollback(paths),
        showHistory: (path) => void history.fileHistory(absolute(path)),
        compareWithBranch: (path) => void history.compareWithBranch(absolute(path)),
      });
      if (items.length > 0) void tauriContextMenu.show(items);
    },
  });
  const replace: Replace = new Replace({
    app,
    editor,
    backend,
    dialogs,
    onWritten: () => {
      void app.checkDisk();
      void git.refresh();
    },
  });

  const sidebar: Sidebar = new Sidebar(
    { activityBar: element("activitybar"), panel: element("sidebar"), sash: element("sash") },
    {
      listDir: (path) => backend.listDir(path),
      search: (query) => workspace.search(query),
      replaceAll: (request) => replace.all(request),
      openFile: (path, location) => void app.openPath(path, location),
      openSymbol: (location) => outline.open(location),
      newFile: (dir) => void workspace.newFile(dir),
      newFolder: (dir) => void workspace.newFolder(dir),
      // Later, as the sidebar says so while it is still being set up.
      outlineOpened: () => queueMicrotask(() => outline.refresh()),
      showContextMenu: (selection) =>
        void tauriContextMenu.show(
          treeMenu(
            selection,
            {
              open: (paths) => {
                void (async () => {
                  for (const path of paths) await app.openPath(path);
                })();
              },
              compareFiles: (paths) => void compare.files(paths),
              compareFolders: (paths) => void compare.folders(paths),
              compareWithClipboard: (path) => void compare.fileWithClipboard(path),
              compareWithActiveTab: (path) => void compare.fileWithActiveTab(path),
              reveal: (path) => void backend.revealInFileManager(path),
              newFile: (dir) => void workspace.newFile(dir),
              newFolder: (dir) => void workspace.newFolder(dir),
            },
            app.activeTab !== null,
            {
              items: selection.map((item) => repo.item(item.path, item.isDir)),
              actions: gitActions,
            },
          ),
        ),
      activateView: (view) => void workspace.activateView(view),
      collapse: () => {
        workspace.setSidebarVisible(false);
        editor.focus();
      },
      resize: (width, windowWidth) => workspace.resizeSidebar(width, windowWidth),
      resetWidth: () => workspace.resetSidebarWidth(),
    },
    commitView,
  );
  const workspace: Workspace = new Workspace({ app, backend, dialogs, sidebar, picker });
  const compare = new Compare({
    app,
    editor,
    backend,
    dialogs,
    clipboard: tauriClipboard,
    view: new CompareView(
      element("compare"),
      {
        paneExtensions: (editable) => editor.paneExtensions(editable),
        languageFor: (fileName) => editor.languageFor(fileName),
        confirm: (message, okLabel) => dialogs.confirm(message, okLabel),
      },
      () => editor.focus(),
      tauriContextMenu,
    ),
  });
  const changes = new Changes({ backend, editor, tabs: () => app.openTabs });
  app.onTabOpened((tab) => void changes.tabOpened(tab));
  const commit = new Commit({
    backend,
    dialogs,
    app,
    compare,
    drafts: localDrafts,
    refresh: () => git.refresh(),
    view: {
      render: (model) => {
        commitView.render(model);
        sidebar.setCommitAvailable(model.available, model.count);
      },
    },
  });
  const branches = new Branches({
    backend,
    dialogs,
    picker,
    status: () => repo.status,
    refresh: () => git.refresh(),
    checkDisk: () => app.checkDisk(),
    compareWithCurrent: (branch) => history.compareBranchWithCurrent(branch),
  });
  const remote = new Remote({
    backend,
    dialogs,
    picker,
    status: () => repo.status,
    refresh: () => git.refresh(),
    checkDisk: () => app.checkDisk(),
    view: { setProgress: (text) => statusBar.setProgress(text) },
  });
  const history = new History({
    backend,
    dialogs,
    picker,
    clipboard: tauriClipboard,
    compare,
    status: () => repo.status,
    activePath: () => app.activePath,
    now: () => Date.now(),
    openVersion: (version, content) => app.openVersion(version, content),
    openFile: (path) => app.openPath(path),
    refresh: () => git.refresh(),
  });
  const git = new Git({
    backend,
    folder: () => workspace.folder,
    onStatus: (status) => {
      repo.setStatus(status);
      void changes.sync(status);
      commit.setStatus(status);
    },
    view: {
      setStates: (states) => {
        repo.setStates(states);
        sidebar.setGitStates(states);
      },
      setSummary: (summary) => statusBar.setGitSummary(summary),
    },
  });
  const formats = new Formats({ app, picker, dialogs });
  const outline: Outline = new Outline({
    app,
    editor,
    picker,
    dialogs,
    view: sidebar,
    showText: () => markdown.showText(),
  });
  const handlers = createCommandHandlers({
    outline,
    formats,
    compare,
    branches,
    remote,
    history,
    app,
    workspace,
    preferences,
    markdown,
    editor,
    picker,
    backend,
    dialogs,
  });

  // Listen before restoring so closing or quitting during startup still
  // works: the window saves its session, then tells the backend.
  await onFlushRequested(() => {
    void app
      .flush()
      .catch((error: unknown) => console.error("cannot save the session", error))
      .finally(() => void backend.windowFlushed());
  });
  await onGitProgress((line) => remote.showProgress(line));
  await onGitAskpass((question) => void remote.askpass(question));
  await onMenuAction((id) => void handlers[id]());
  await onSettingsChanged(() => void preferences.reload());

  // The editor's own menu, with comparisons; the clipboard is compared
  // with the selection when there is one.
  element("panes").addEventListener("contextmenu", (event) => {
    if (!(event.target as HTMLElement).closest(".editor")) return;
    const tab = app.activeTab;
    if (tab === null) return;
    event.preventDefault();
    void tauriContextMenu.show(
      editorMenu(
        {
          hasSelection: editor.getSelection(tab.id) !== null,
          hasFile: tab.path !== null,
          git: tab.path === null ? null : repo.item(tab.path, false),
        },
        {
          undo: () => editor.undo(),
          redo: () => editor.redo(),
          selectAll: () => editor.selectAll(),
          compareWithClipboard: () => void compare.withClipboard(),
          compareWithSaved: () => void compare.withSaved(),
        },
        gitActions,
      ),
    );
  });

  // A folder window with every tab closed shows hints instead of an editor.
  const empty = element("empty");
  for (const hint of empty.querySelectorAll<HTMLButtonElement>("button[data-command]")) {
    const command = hint.dataset.command;
    hint.addEventListener("click", () => {
      if (isCommandId(command)) void handlers[command]();
    });
  }
  app.onTabsChanged(() => {
    empty.hidden = app.hasTabs;
  });

  app.onTabsChanged(() => markdown.update());
  app.onTabsChanged(() => outline.schedule());
  app.onTextEdited(() => outline.schedule());
  app.onTextEdited(() => {
    if (markdown.previewing) markdown.update();
  });

  await preferences.load();
  app.onTabsChanged((path) => sidebar.setActivePath(path));
  await app.start();
  workspace.restore();
  markdown.applyZoom();
  void git.refresh();

  app.onFileSaved((path) => {
    if (preferences.isSettingsFile(path)) {
      void preferences.reload();
      void announceSettingsChanged();
    }
    sidebar.refresh();
    void git.refresh();
  });

  // Files handed over from outside: queued at launch, then live.
  await onOpenPaths((paths) => void workspace.openExternal(paths));
  await onDropPaths((paths) => void workspace.openExternal(paths));
  await workspace.openExternal(await backend.takeLaunchPaths());

  // A window opened for `jot diff` / `jot merge` (git difftool / mergetool).
  const external = await backend.takeExternalRequest();
  if (external) void compare.handleExternal(external);

  // Notice changes made by other programs.
  await onWindowFocused(() => {
    void app.checkDisk();
    sidebar.refresh();
    void git.refresh();
  });
  setInterval(() => {
    if (document.hasFocus()) void app.checkDisk();
  }, DISK_CHECK_INTERVAL_MS);
}

main().catch((error: unknown) => {
  console.error("Jot failed to start", error);
});
