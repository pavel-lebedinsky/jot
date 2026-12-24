// Tauri implementations of the ports in `ports.ts`.

import { invoke } from "@tauri-apps/api/core";
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ask, confirm, message, open, save } from "@tauri-apps/plugin-dialog";

import type {
  Blame,
  BranchInfo,
  CommitRequest,
  FileChange,
  GitCommit,
  LogQuery,
  StashEntry,
  DirEntry,
  ExternalRequest,
  FileContents,
  FileList,
  FolderComparison,
  GitDetection,
  Manifest,
  RestoredSession,
  SearchQuery,
  SearchResults,
} from "../core/types";
import type { Backend, Clipboard, ContextMenuPort, Dialogs, Drafts, WindowPort } from "../ports";

export const tauriBackend: Backend = {
  restoreSession: () => invoke<RestoredSession>("restore_session"),
  saveBuffer: (id, contents) => invoke("save_buffer", { id, contents }),
  saveManifest: (manifest: Manifest) => invoke("save_manifest", { manifest }),
  readFile: (path, encoding) => invoke<FileContents>("read_file", { path, encoding }),
  writeFile: (path, contents, format) =>
    invoke<{ modified: number | null }>("write_file", { path, contents, ...format }),
  createFile: (path) => invoke("create_file", { path }),
  createDir: (path) => invoke("create_dir", { path }),
  statFiles: (paths) => invoke<(number | null)[]>("stat_files", { paths }),
  isDirectory: (path) => invoke<boolean>("is_directory", { path }),
  listDir: (path) => invoke<DirEntry[]>("list_dir", { path }),
  listFiles: (root) => invoke<FileList>("list_files", { root }),
  searchFiles: (root, query: SearchQuery) => invoke<SearchResults>("search_files", { root, query }),
  replaceText: (text, query, replacement, lines) =>
    invoke("replace_text", { text, query, replacement, lines }),
  replaceFiles: (query, replacement, files) =>
    invoke("replace_files", { query, replacement, files }),
  settingsPath: () => invoke<string>("settings_path"),
  setShortcuts: (shortcuts) => invoke("set_shortcuts", { shortcuts }),
  takeLaunchPaths: () => invoke<string[]>("take_launch_paths"),
  revealInFileManager: (path) => invoke("reveal_in_file_manager", { path }),
  windowFlushed: () => invoke("window_flushed"),
  newWindow: () => invoke("new_window"),
  closeWindow: () => invoke("close_window"),
  reopenClosedWindow: () => invoke("reopen_closed_window"),
  openFolder: (folder, replaceBlank) => invoke("open_folder", { folder, replaceBlank }),
  closeFolder: () => invoke("close_folder"),
  compareFolders: (roots) => invoke<FolderComparison>("compare_folders", { roots }),
  gitCommit: (folder, request: CommitRequest) => invoke<string>("git_commit", { folder, request }),
  gitRollback: (folder, paths) => invoke("git_rollback", { folder, paths }),
  gitStage: (folder, paths) => invoke("git_stage", { folder, paths }),
  gitHeadMessage: (folder) => invoke<string | null>("git_head_message", { folder }),
  gitBranches: (folder) => invoke<BranchInfo[]>("git_branches", { folder }),
  gitCheckout: (folder, name, remote) => invoke("git_checkout", { folder, name, remote }),
  gitCreateBranch: (folder, name, start) => invoke("git_create_branch", { folder, name, start }),
  gitRenameBranch: (folder, from, to) => invoke("git_rename_branch", { folder, from, to }),
  gitDeleteBranch: (folder, name, force) => invoke("git_delete_branch", { folder, name, force }),
  gitMerge: (folder, name) => invoke<string>("git_merge", { folder, name }),
  gitRebase: (folder, onto) => invoke<string>("git_rebase", { folder, onto }),
  gitOperation: (folder) => invoke<"merge" | "rebase" | null>("git_operation", { folder }),
  gitAbort: (folder) => invoke("git_abort", { folder }),
  gitStashPush: (folder, message, includeUntracked) =>
    invoke<string>("git_stash_push", { folder, message, includeUntracked }),
  gitStashList: (folder) => invoke<StashEntry[]>("git_stash_list", { folder }),
  gitStashApply: (folder, index, pop) => invoke<string>("git_stash_apply", { folder, index, pop }),
  gitFetch: (folder) => invoke<string>("git_fetch", { folder }),
  gitPull: (folder) => invoke<string>("git_pull", { folder }),
  gitPush: (folder) => invoke<string>("git_push", { folder }),
  gitOutgoing: (folder) => invoke<string[]>("git_outgoing", { folder }),
  openUrl: (url) => invoke("open_url", { url }),
  readImage: (path) => invoke<string>("read_image", { path }),
  gitAskpassReply: (id, answer) => invoke("git_askpass_reply", { id, answer }),
  gitCancel: (folder) => invoke("git_cancel", { folder }),
  gitLog: (folder, query: LogQuery) => invoke<GitCommit[]>("git_log", { folder, query }),
  gitCommitChanges: (folder, hash) => invoke<FileChange[]>("git_commit_changes", { folder, hash }),
  gitDiffNames: (folder, from, to) => invoke<FileChange[]>("git_diff_names", { folder, from, to }),
  gitShowFile: (folder, rev, path) => invoke<string | null>("git_show_file", { folder, rev, path }),
  gitRelativePath: (path) => invoke<string>("git_relative_path", { path }),
  gitBlame: (path, text) => invoke<Blame>("git_blame", { path, text }),
  gitBaseText: (path) => invoke<string | null>("git_base_text", { path }),
  gitStatus: (folder) => invoke<GitDetection>("git_status", { folder }),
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
  writeText: (text) => writeText(text),
};

/** The last context menu shown; released when the next one is built. */
let lastMenu: Menu | null = null;

export const tauriContextMenu: ContextMenuPort = {
  async show(items) {
    const native = { cut: "Cut", copy: "Copy", paste: "Paste" } as const;
    const built: (MenuItem | CheckMenuItem | PredefinedMenuItem)[] = [];
    for (const item of items) {
      if ("separator" in item) {
        built.push(await PredefinedMenuItem.new({ item: "Separator" }));
      } else if ("native" in item) {
        built.push(await PredefinedMenuItem.new({ item: native[item.native] }));
      } else if (item.checked !== undefined) {
        built.push(
          await CheckMenuItem.new({
            text: item.label,
            enabled: item.enabled ?? true,
            checked: item.checked,
            action: () => item.action(),
          }),
        );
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

const DRAFT_KEY = "jot.commitDraft:";

export const localDrafts: Drafts = {
  load: (root) => localStorage.getItem(DRAFT_KEY + root) ?? "",
  save(root, message) {
    if (message === "") localStorage.removeItem(DRAFT_KEY + root);
    else localStorage.setItem(DRAFT_KEY + root, message);
  },
};
