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

/** An old version of a file, shown in a read-only tab: `path` as of commit `rev`. */
export interface FileVersion {
  root: string;
  rev: string;
  /** Relative to the repository's `root`. */
  path: string;
}

export interface TabRecord extends ViewState {
  /** Set when a Markdown tab is shown formatted. */
  markdownMode?: "live" | "preview" | null;
  id: string;
  path: string | null;
  dirty: boolean;
  /** File modification time (ms) the tab's text was last in sync with. */
  diskModified: number | null;
  /** Set for a read-only tab; its text is read from Git again on restore. */
  version?: FileVersion | null;
  /** The file's encoding, when not plain UTF-8. */
  encoding?: string | null;
  bom?: boolean;
  /** Set to 1 for a tab in the second pane of a split view. */
  pane?: 1 | null;
  /** Set for a second view of the tab with this id. */
  linkedTo?: string | null;
}

export type SidebarView = "files" | "search" | "commit" | "outline";

export interface WorkspaceState {
  folder: string | null;
  sidebarVisible: boolean;
  sidebarView: SidebarView;
  /** Sidebar width in pixels; `null` uses the default. */
  sidebarWidth: number | null;
  /** The panes of a split view are one above the other. */
  splitDown?: boolean;
  /**
   * How the outline view is saved: older versions cannot read a session that
   * names a view they do not have, so `sidebarView` says `files` there.
   */
  sidebarOutline?: boolean;
  /** The first pane's percentage of a split view. */
  splitShare?: number | null;
  /** This window's zoom of the editor's text, in font-size steps. */
  zoom: number;
  /** This window's zoom of formatted Markdown, in steps of 10%. */
  markdownZoom: number;
  /** This window's width of the formatted page, in ems; `null` is normal. */
  markdownWidth: number | null;
}

export const DEFAULT_WORKSPACE: WorkspaceState = {
  folder: null,
  sidebarVisible: false,
  sidebarView: "files",
  sidebarWidth: null,
  zoom: 0,
  markdownZoom: 0,
  markdownWidth: null,
};

export interface Manifest {
  version: number;
  tabs: TabRecord[];
  activeTabId: string | null;
  workspace: WorkspaceState;
  /** The tab shown by the pane without the focus. */
  otherActiveTabId?: string | null;
}

export interface RestoredTab extends ViewState {
  markdownMode?: "live" | "preview" | null;
  version?: FileVersion | null;
  id: string;
  path: string | null;
  content: string;
  dirty: boolean;
  diskModified: number | null;
  encoding?: string | null;
  bom?: boolean;
  /** Set to 1 for a tab in the second pane of a split view. */
  pane?: 1 | null;
  /** Set for a second view of the tab with this id. */
  linkedTo?: string | null;
}

export interface RestoredSession {
  tabs: RestoredTab[];
  activeTabId: string | null;
  workspace: WorkspaceState;
  /** The tab shown by the pane without the focus. */
  otherActiveTabId?: string | null;
}

export interface FileContents {
  content: string;
  /** Modification time in ms since the epoch, if known. */
  modified: number | null;
  /** The encoding it was read with, or `binary`; UTF-8 if absent. */
  encoding?: string;
  bom?: boolean;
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
  /** What the matches would become; set to preview a replacement. */
  replacement?: string;
}

/** Positions are UTF-16 offsets, like JavaScript strings and the editor. */
export interface LineMatch {
  line: number;
  column: number;
  length: number;
  preview: string;
  ranges: [number, number][];
  /** Identifies the line's text. */
  hash: string;
  /** The preview after replacing. */
  after?: string | null;
}

export interface FileMatches {
  path: string;
  relativePath: string;
  matches: LineMatch[];
}

/** A previewed line the user chose to change. */
export interface ChosenLine {
  line: number;
  hash: string;
}

export interface ChosenFile {
  path: string;
  lines: ChosenLine[];
}

/** The outcome of replacing in a text. */
export interface Replaced {
  text: string;
  count: number;
  /** Chosen lines no longer as they were previewed. */
  changed: number;
}

export interface Skipped {
  path: string;
  reason: string;
}

export interface ReplaceReport {
  count: number;
  files: number;
  skipped: Skipped[];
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
  /** A merge is waiting to be committed. */
  merging: boolean;
}

/** What to commit: only `paths` (relative to the repository root) go into it. */
export interface CommitRequest {
  message: string;
  paths: string[];
  amend: boolean;
}

/** What looking for a Git repository in a folder found. */
export type GitDetection =
  | ({ kind: "repository" } & GitStatus)
  | { kind: "notRepository" }
  | { kind: "unavailable"; reason: string };

export interface BranchInfo {
  /** `main`, or `origin/main` for a remote branch. */
  name: string;
  remote: boolean;
  current: boolean;
  upstream: string | null;
  /** When the branch's last commit was made, in Unix seconds. */
  date: number;
}

export interface StashEntry {
  index: number;
  message: string;
}

export interface GitCommit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Unix seconds. */
  date: number;
  /** Branches, tags and `HEAD` at this commit, as Git decorates them (`HEAD -> main`). */
  refs: string[];
  subject: string;
  body: string;
  /** Where the file being followed was called in this commit. */
  path: string | null;
}

export interface LogQuery {
  /** Only commits that touched this file, following renames. */
  path?: string;
  text?: string;
  author?: string;
  rev?: string;
  /** Every branch and tag instead of one starting point. */
  all?: boolean;
  skip: number;
  limit: number;
}

export interface FileChange {
  /** `A`dded, `M`odified, `D`eleted, `R`enamed or `C`opied. */
  status: string;
  path: string;
  oldPath: string | null;
}

export interface BlameCommit {
  hash: string;
  author: string;
  date: number;
  summary: string;
  uncommitted: boolean;
}

export interface Blame {
  commits: BlameCommit[];
  /** For each line, an index into `commits`. */
  lines: number[];
}
