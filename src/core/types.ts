// Data shapes shared with the Rust backend (`src-tauri/src/*.rs`).
// Field names match the backend's camelCase serde output.

export const MANIFEST_VERSION = 1;

export interface Selection {
  anchor: number;
  head: number;
}

/** Where the user was in a tab: cursor and scroll position. */
export interface ViewState {
  selection: Selection | null;
  /** Text offset of the first visible line. */
  scrollAnchor: number | null;
}

export interface TabRecord extends ViewState {
  id: string;
  path: string | null;
  dirty: boolean;
  /** File modification time (ms) the tab's text was last in sync with. */
  diskModified: number | null;
}

export type SidebarView = "files" | "search";

export interface WorkspaceState {
  folder: string | null;
  sidebarVisible: boolean;
  sidebarView: SidebarView;
  /** Sidebar width in pixels; `null` uses the default. */
  sidebarWidth: number | null;
}

export const DEFAULT_WORKSPACE: WorkspaceState = {
  folder: null,
  sidebarVisible: false,
  sidebarView: "files",
  sidebarWidth: null,
};

export interface Manifest {
  version: number;
  tabs: TabRecord[];
  activeTabId: string | null;
  workspace: WorkspaceState;
}

export interface RestoredTab extends ViewState {
  id: string;
  path: string | null;
  content: string;
  dirty: boolean;
  diskModified: number | null;
}

export interface RestoredSession {
  tabs: RestoredTab[];
  activeTabId: string | null;
  workspace: WorkspaceState;
}

export interface FileContents {
  content: string;
  /** Modification time in ms since the epoch, if known. */
  modified: number | null;
}

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface FileList {
  /** Relative to the listed folder, `/`-separated. */
  files: string[];
  truncated: boolean;
}

export interface SearchQuery {
  pattern: string;
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
}

/** Positions are UTF-16 offsets, like JavaScript strings and the editor. */
export interface LineMatch {
  line: number;
  column: number;
  length: number;
  preview: string;
  ranges: [number, number][];
}

export interface FileMatches {
  path: string;
  relativePath: string;
  matches: LineMatch[];
}

export interface SearchResults {
  files: FileMatches[];
  matchCount: number;
  truncated: boolean;
}

/** A diff or merge requested from the command line (`git difftool`/`mergetool`). */
export type ExternalRequest =
  | { kind: "diff"; id: number; left: string; right: string }
  | { kind: "merge"; id: number; local: string; base: string; remote: string; merged: string };

/** A file found under two or three compared folders. */
export interface ComparedFile {
  /** Relative to each folder, with `/` separators. */
  path: string;
  /** Per folder: `null` where missing, else a group; equal groups mean identical contents. */
  groups: (number | null)[];
}

export interface FolderComparison {
  files: ComparedFile[];
  truncated: boolean;
}

export interface GitBranch {
  /** `null` when `HEAD` is detached. */
  name: string | null;
  /** `null` before the first commit. */
  oid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface GitChangedFile {
  /** Relative to the repository root, `/`-separated; folders end in `/`. */
  path: string;
  /** Git's two-letter code (index, working tree; `.` unchanged; `??` untracked; `!!` ignored). */
  xy: string;
  renamedFrom: string | null;
}

export interface GitStatus {
  /** The repository's top folder, spelled like the opened folder. */
  root: string;
  branch: GitBranch;
  files: GitChangedFile[];
  truncated: boolean;
}

/** What looking for a Git repository in a folder found. */
export type GitDetection =
  | ({ kind: "repository" } & GitStatus)
  | { kind: "notRepository" }
  | { kind: "unavailable"; reason: string };
