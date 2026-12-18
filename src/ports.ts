// The interfaces controllers depend on. Tauri and the DOM implement them in
// production (`platform/`, `ui/`); tests implement them with fakes.

import type {
  DirEntry,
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
}

export interface Dialogs {
  pickFilesToOpen(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  pickSavePath(defaultPath: string | null): Promise<string | null>;
  /** Asks before closing a tab with unsaved changes. */
  confirmDiscard(title: string): Promise<boolean>;
  /** Asks whether to replace unsaved changes with the file's new contents. */
  confirmReload(title: string): Promise<boolean>;
  showError(message: string): Promise<void>;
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
