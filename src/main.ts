// Composition root: builds the real adapters and wires them into the
// controllers.

import "./styles.css";

import { App } from "./app";
import { Changes } from "./changes";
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
import { editorMenu, treeMenu } from "./menus";
import {
  tauriBackend,
  tauriClipboard,
  tauriContextMenu,
  tauriDialogs,
  tauriWindow,
} from "./platform/tauri";
import { Preferences } from "./preferences";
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
  });
  const statusBar = new StatusBar(element("status"));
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
    ),
  });
  const changes = new Changes({ backend, editor, tabs: () => app.openTabs });
  app.onTabOpened((tab) => void changes.tabOpened(tab));
  const git = new Git({
    backend,
    folder: () => workspace.folder,
    onStatus: (status) => void changes.sync(status),
    view: {
      setStates: (states) => sidebar.setGitStates(states),
      setBranch: (label, tooltip) => statusBar.setBranch(label, tooltip),
    },
  });
  const handlers = createCommandHandlers({
    compare,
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
        { hasSelection: editor.getSelection(tab.id) !== null, hasFile: tab.path !== null },
        {
          undo: () => editor.undo(),
          redo: () => editor.redo(),
          selectAll: () => editor.selectAll(),
          compareWithClipboard: () => void compare.withClipboard(),
          compareWithSaved: () => void compare.withSaved(),
          compareWithLastCommit: () => void compare.withLastCommit(),
        },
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
