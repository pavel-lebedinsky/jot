// The interfaces controllers depend on. Tauri and the DOM implement them in
// production (`platform/`, `ui/`); tests implement them with fakes.

import type {
  DirEntry,
  ExternalRequest,
  FolderComparison,
  GitStatus,
  FileContents,
  FileList,
  Manifest,
  RestoredSession,
  SearchQuery,
  SearchResults,
  ViewState,
} from "./core/types";

export interface Backend {
  restoreSession(): Promise<RestoredSession>;
  saveBuffer(id: string, contents: string): Promise<void>;
  saveManifest(manifest: Manifest): Promise<void>;
  readFile(path: string): Promise<FileContents>;
  writeFile(path: string, contents: string): Promise<{ modified: number | null }>;
  /** Modification times, `null` for files that do not exist. */
  statFiles(paths: string[]): Promise<(number | null)[]>;
  isDirectory(path: string): Promise<boolean>;
  listDir(path: string): Promise<DirEntry[]>;
  listFiles(root: string): Promise<FileList>;
  searchFiles(root: string, query: SearchQuery): Promise<SearchResults>;
  settingsPath(): Promise<string>;
  takeLaunchPaths(): Promise<string[]>;
  revealInFileManager(path: string): Promise<void>;
  /** Tells the backend this window saved its session after a close or quit request. */
  windowFlushed(): Promise<void>;
  newWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  reopenClosedWindow(): Promise<void>;
  /** Shows `folder` in its window; replaces this window if `replaceBlank`. */
  openFolder(folder: string, replaceBlank: boolean): Promise<void>;
  /** Puts this window's folder away, leaving an empty window. */
  closeFolder(): Promise<void>;
  /** Which files differ between two or three folders. */
  compareFolders(roots: string[]): Promise<FolderComparison>;
  /** What change markers compare `path` against, or `null` for no markers. */
  gitBaseText(path: string): Promise<string | null>;
  /** The Git status for `folder`; `null` if it is not in a repository. */
  gitStatus(folder: string): Promise<GitStatus | null>;
  /** `path` as of the last Git commit. */
  gitHeadVersion(path: string): Promise<string>;
  /** The diff or merge this window was opened for, if any. */
  takeExternalRequest(): Promise<ExternalRequest | null>;
  /** Reports the end of an external diff or merge; `ok` means a merge was saved. */
  finishExternalRequest(id: number, ok: boolean): Promise<void>;
}

/** An entry of a context menu. */
export type MenuItem =
  | { label: string; action: () => void; enabled?: boolean }
  | { separator: true }
  /** Cut, Copy and Paste as the system provides them. */
  | { native: "cut" | "copy" | "paste" };

export interface ContextMenuPort {
  /** Shows a menu at the mouse pointer. */
  show(items: MenuItem[]): Promise<void>;
}

/** The selected text of a tab; offsets count characters with `\n` line breaks. */
export interface TextRange {
  from: number;
  to: number;
  text: string;
}

export interface Clipboard {
  readText(): Promise<string>;
}

export interface Dialogs {
  pickFilesToOpen(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  pickSavePath(defaultPath: string | null): Promise<string | null>;
  /** Asks before closing a tab with unsaved changes. */
  confirmDiscard(title: string): Promise<boolean>;
  /** Asks whether to replace unsaved changes with the file's new contents. */
  confirmReload(title: string): Promise<boolean>;
  showError(message: string): Promise<void>;
  showInfo(message: string): Promise<void>;
  /** A yes/no question; resolves true for `okLabel`. */
  confirm(message: string, okLabel: string): Promise<boolean>;
}

/** A place in a file; `line` is 1-based, `column` a UTF-16 offset. */
export interface Location {
  line: number;
  column: number;
  length: number;
}

export interface StatusInfo {
  line: number;
  column: number;
  /** Number of cursors / selections. */
  selections: number;
  selectedChars: number;
  language: string | null;
  lineEnding: "LF" | "CRLF";
  indent: string;
}

export interface EditorPort {
  open(id: string, content: string, fileName: string | null, view: ViewState | null): void;
  show(id: string): void;
  close(id: string): void;
  getText(id: string): string;
  getViewState(id: string): ViewState;
  setFileName(id: string, fileName: string): void;
  /** Replaces a tab's text with new contents from disk, keeping it undoable. */
  replaceText(id: string, content: string): void;
  /** Changes a tab's text as if the user had typed it (marks it unsaved). */
  editText(id: string, content: string): void;
  /**
   * Sets the text change markers compare tab `id` against (its last
   * committed text); `null` shows no markers.
   */
  setChangeBase(id: string, base: string | null): void;
  /** Moves the cursor to the next (or previous) change since the last commit. */
  goToChange(direction: 1 | -1): void;
  /** Shows no tab at all (a folder window with nothing open). */
  clear(): void;
  /** The main selection of tab `id`, or `null` if nothing is selected. */
  getSelection(id: string): TextRange | null;
  /** Replaces part of a tab's text as if the user had typed it. */
  replaceRange(id: string, from: number, to: number, text: string): void;
  selectAll(): void;
  /** Selects `location` in tab `id` and scrolls it into view. */
  reveal(id: string, location: Location): void;
  getStatus(id: string): StatusInfo | null;
  undo(): void;
  redo(): void;
  find(): void;
  goToLine(): void;
  focus(): void;
}

export interface TabView {
  id: string;
  title: string;
  tooltip: string;
  dirty: boolean;
  deleted: boolean;
}

export interface TabBarPort {
  render(tabs: TabView[], activeId: string | null): void;
}

export interface StatusBarPort {
  render(status: StatusInfo | null): void;
}

export interface WindowPort {
  setTitle(title: string): void;
}
