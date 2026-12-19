// Composition root: builds the real adapters and wires them into the
// controllers.

import "./styles.css";

import { App } from "./app";
import { Branches } from "./branches";
import { Changes } from "./changes";
import { Commit } from "./commit";
import { History } from "./history";
import { Remote } from "./remote";
import { Git } from "./git";
import { Compare } from "./compare";
import type { Settings } from "./core/settings";
import { isCommandId } from "./commands";
import { createCommandHandlers } from "./handlers";
import {
  announceSettingsChanged,
  onDropPaths,
  onFlushRequested,
  onMenuAction,
  onOpenPaths,
  onSettingsChanged,
  onWindowFocused,
} from "./platform/events";
import type { Blame, GitStatus } from "./core/types";
import type { GitStates } from "./core/gitstatus";
import { joinPath } from "./core/text";
import { type GitItem, type GitMenuActions, commitMenu, editorMenu, treeMenu } from "./menus";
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
import { Sidebar } from "./ui/sidebar";
import { StatusBar } from "./ui/statusbar";
import { CompareView } from "./ui/compareview";
import { TabBar } from "./ui/tabbar";
import { Workspace } from "./workspace";

/** How often open files are compared with the disk while Jot is focused. */
const DISK_CHECK_INTERVAL_MS = 2000;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id} in index.html`);
  return found;
}

async function main(): Promise<void> {
  const backend = tauriBackend;
  const dialogs = tauriDialogs;

  const editor = new EditorHost(element("editor"), {
    onTextChanged: (id) => app.onTextChanged(id),
    onViewChanged: () => app.onViewChanged(),
    onZoom: (steps) => void preferences.zoomBy(steps),
    onShowChanges: () => void compare.withLastCommit(),
    onBlameRequest: async (id: string, text: string): Promise<Blame | null> => {
      const path: string | null | undefined = app.openTabs.find((tab) => tab.id === id)?.path;
      return path ? backend.gitBlame(path, text) : null;
    },
    onShowCommit: (hash) => void history.showCommitByHash(hash),
  });
  const statusBar = new StatusBar(element("status"), {
    onBranchClick: () => void branches.showPopup(),
    onProgressClick: () => void remote.cancel(),
  });
  const app = new App({
    backend,
    dialogs,
    editor,
    tabBar: new TabBar(element("tabs"), {
      onSelect: (id) => app.selectTab(id),
      onClose: (id) => void app.closeTab(id),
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
        editor.applySettings(settings);
      },
    },
    onWritten: () => void announceSettingsChanged(),
  });

  const picker = new Picker(document.body, () => editor.focus());
  /** The latest status of the repository the folder is in, or `null`. */
  let latestStatus: GitStatus | null = null;
  let latestStates: GitStates | null = null;
  /** `path` relative to the repository's root, or `null` outside it. */
  const repoRelative = (path: string): string | null => {
    const root = latestStatus?.root;
    return root !== undefined && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
  };
  const absolute = (relative: string): string => joinPath(latestStatus?.root ?? "", relative);
  const gitItem = (path: string, isDir: boolean): GitItem => ({
    path,
    isDir,
    state: repoRelative(path) === null ? null : (latestStates?.get(path) ?? "clean"),
  });
  const relatives = (paths: string[]): string[] =>
    paths.flatMap((path) => repoRelative(path) ?? []);
  const gitActions: GitMenuActions = {
    showHistory: (path, isDir) => void history.pathHistory(path, isDir ? "folder" : "file"),
    compareWithLastCommit: (path) => void compare.fileWithLastCommit(path),
    compareWithBranch: (path) => void history.compareWithBranch(path),
    annotate: () => editor.toggleBlame(),
    resolve: (path) => {
      const relative = repoRelative(path);
      if (relative !== null) void commit.resolve(relative);
    },
    commit: (paths) => {
      commit.focusOn(relatives(paths));
      void workspace.setSidebarView("commit", true);
    },
    add: (paths) => void commit.add(relatives(paths)),
    rollback: (paths) => void commit.rollbackUnder(relatives(paths)),
  };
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
  const sidebar: Sidebar = new Sidebar(
    { activityBar: element("activitybar"), panel: element("sidebar"), sash: element("sash") },
    {
      listDir: (path) => backend.listDir(path),
      search: (query) => workspace.search(query),
      openFile: (path, location) => void app.openPath(path, location),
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
            },
            app.activeTab !== null,
            {
              items: selection.map((item) => gitItem(item.path, item.isDir)),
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
    status: () => latestStatus,
    refresh: () => git.refresh(),
    checkDisk: () => app.checkDisk(),
    compareWithCurrent: (branch) => history.compareBranchWithCurrent(branch),
  });
  const remote = new Remote({
    backend,
    dialogs,
    status: () => latestStatus,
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
    status: () => latestStatus,
    activePath: () => app.activePath,
    now: () => Date.now(),
    openFile: (path) => app.openPath(path),
    refresh: () => git.refresh(),
  });
  const git = new Git({
    backend,
    folder: () => workspace.folder,
    onStatus: (status) => {
      latestStatus = status;
      void changes.sync(status);
      commit.setStatus(status);
    },
    view: {
      setStates: (states) => {
        latestStates = states;
        sidebar.setGitStates(states);
      },
      setSummary: (summary) => statusBar.setGitSummary(summary),
    },
  });
  const handlers = createCommandHandlers({
    compare,
    branches,
    remote,
    history,
    app,
    workspace,
    preferences,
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
  await onMenuAction((id) => void handlers[id]());
  await onSettingsChanged(() => void preferences.reload());

  // The editor's own menu, with comparisons; the clipboard is compared
  // with the selection when there is one.
  element("editor").addEventListener("contextmenu", (event) => {
    const tab = app.activeTab;
    if (tab === null) return;
    event.preventDefault();
    void tauriContextMenu.show(
      editorMenu(
        {
          hasSelection: editor.getSelection(tab.id) !== null,
          hasFile: tab.path !== null,
          git: tab.path === null ? null : gitItem(tab.path, false),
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

  await preferences.load();
  app.onTabsChanged((path) => sidebar.setActivePath(path));
  await app.start();
  workspace.restore();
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
