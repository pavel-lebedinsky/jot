// Tauri implementations of the ports in `ports.ts`.

import { invoke } from "@tauri-apps/api/core";
import { Menu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { ask, confirm, message, open, save } from "@tauri-apps/plugin-dialog";

import type {
  DirEntry,
  ExternalRequest,
  FileContents,
  FileList,
  FolderComparison,
  GitStatus,
  Manifest,
  RestoredSession,
  SearchQuery,
  SearchResults,
} from "../core/types";
import type { Backend, Clipboard, ContextMenuPort, Dialogs, WindowPort } from "../ports";

export const tauriBackend: Backend = {
  restoreSession: () => invoke<RestoredSession>("restore_session"),
  saveBuffer: (id, contents) => invoke("save_buffer", { id, contents }),
  saveManifest: (manifest: Manifest) => invoke("save_manifest", { manifest }),
  readFile: (path) => invoke<FileContents>("read_file", { path }),
  writeFile: (path, contents) =>
    invoke<{ modified: number | null }>("write_file", { path, contents }),
  statFiles: (paths) => invoke<(number | null)[]>("stat_files", { paths }),
  isDirectory: (path) => invoke<boolean>("is_directory", { path }),
  listDir: (path) => invoke<DirEntry[]>("list_dir", { path }),
  listFiles: (root) => invoke<FileList>("list_files", { root }),
  searchFiles: (root, query: SearchQuery) => invoke<SearchResults>("search_files", { root, query }),
  settingsPath: () => invoke<string>("settings_path"),
  takeLaunchPaths: () => invoke<string[]>("take_launch_paths"),
  revealInFileManager: (path) => invoke("reveal_in_file_manager", { path }),
  windowFlushed: () => invoke("window_flushed"),
  newWindow: () => invoke("new_window"),
  closeWindow: () => invoke("close_window"),
  reopenClosedWindow: () => invoke("reopen_closed_window"),
  openFolder: (folder, replaceBlank) => invoke("open_folder", { folder, replaceBlank }),
  closeFolder: () => invoke("close_folder"),
  compareFolders: (roots) => invoke<FolderComparison>("compare_folders", { roots }),
  gitBaseText: (path) => invoke<string | null>("git_base_text", { path }),
  gitStatus: (folder) => invoke<GitStatus | null>("git_status", { folder }),
  gitHeadVersion: (path) => invoke<string>("git_head_version", { path }),
  takeExternalRequest: () => invoke<ExternalRequest | null>("take_external_request"),
  finishExternalRequest: (id, ok) => invoke("finish_external_request", { id, ok }),
};

export const tauriDialogs: Dialogs = {
  async pickFilesToOpen() {
    const picked = await open({ multiple: true, directory: false });
    if (picked === null) return [];
    return Array.isArray(picked) ? picked : [picked];
  },

  pickFolder: () => open({ multiple: false, directory: true }),

  pickFile: () => open({ multiple: false, directory: false }),

  pickSavePath: (defaultPath) => save(defaultPath === null ? {} : { defaultPath }),

  confirmDiscard: (title) =>
    confirm(`"${title}" has unsaved changes. Close it and discard them?`, {
      title: "Discard changes?",
      kind: "warning",
      okLabel: "Discard",
      cancelLabel: "Cancel",
    }),

  confirmReload: (title) =>
    ask(
      `"${title}" was changed by another program, and you have unsaved changes.\n\nReload it and lose your changes, or keep your version?`,
      {
        title: "File changed on disk",
        kind: "warning",
        okLabel: "Reload",
        cancelLabel: "Keep Mine",
      },
    ),

  async showError(text) {
    await message(text, { title: "Jot", kind: "error" });
  },

  async showInfo(text) {
    await message(text, { title: "Jot", kind: "info" });
  },

  confirm: (text, okLabel) =>
    ask(text, { title: "Jot", kind: "warning", okLabel, cancelLabel: "Cancel" }),
};

export const tauriWindow: WindowPort = {
  setTitle(title) {
    getCurrentWindow()
      .setTitle(title)
      .catch((error: unknown) => console.warn("cannot set window title", error));
  },
};

export const tauriClipboard: Clipboard = {
  readText: () => readText(),
};

/** The last context menu shown; released when the next one is built. */
let lastMenu: Menu | null = null;

export const tauriContextMenu: ContextMenuPort = {
  async show(items) {
    const native = { cut: "Cut", copy: "Copy", paste: "Paste" } as const;
    const built: (MenuItem | PredefinedMenuItem)[] = [];
    for (const item of items) {
      if ("separator" in item) {
        built.push(await PredefinedMenuItem.new({ item: "Separator" }));
      } else if ("native" in item) {
        built.push(await PredefinedMenuItem.new({ item: native[item.native] }));
      } else {
        built.push(
          await MenuItem.new({
            text: item.label,
            enabled: item.enabled ?? true,
            action: () => item.action(),
          }),
        );
      }
    }
    const menu = await Menu.new({ items: built });
    const previous = lastMenu;
    lastMenu = menu;
    if (previous) void previous.close();
    await menu.popup();
  },
};
