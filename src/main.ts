// Composition root: builds the real adapters and wires them into the
// controllers.

import "./styles.css";

import { App } from "./app";
import { Compare } from "./compare";
import type { Settings } from "./core/settings";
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
import { tauriBackend, tauriClipboard, tauriDialogs, tauriWindow } from "./platform/tauri";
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
  });
  const app = new App({
    backend,
    dialogs,
    editor,
    tabBar: new TabBar(element("tabs"), {
      onSelect: (id) => app.selectTab(id),
      onClose: (id) => void app.closeTab(id),
    }),
    statusBar: new StatusBar(element("status")),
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

  await preferences.load();
  app.onTabsChanged((path) => sidebar.setActivePath(path));
  await app.start();
  workspace.restore();

  app.onFileSaved((path) => {
    if (preferences.isSettingsFile(path)) {
      void preferences.reload();
      void announceSettingsChanged();
    }
    sidebar.refresh();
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
  });
  setInterval(() => {
    if (document.hasFocus()) void app.checkDisk();
  }, DISK_CHECK_INTERVAL_MS);
}

main().catch((error: unknown) => {
  console.error("Jot failed to start", error);
});
