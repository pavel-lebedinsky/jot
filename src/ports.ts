import type { TextFormat } from "./core/encodings";
// The interfaces controllers depend on. Tauri and the DOM implement them in
// production (`platform/`, `ui/`); tests implement them with fakes.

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
  FolderComparison,
  GitDetection,
  FileContents,
  FileList,
  Manifest,
  RestoredSession,
  SearchQuery,
  SearchResults,
  ChosenFile,
  ChosenLine,
  Replaced,
  ReplaceReport,
  ViewState,
} from "./core/types";

export interface Backend {
  restoreSession(): Promise<RestoredSession>;
  saveBuffer(id: string, contents: string): Promise<void>;
  saveManifest(manifest: Manifest): Promise<void>;
  /** Reads as `encoding` (failing if that would lose bytes); without it, detects. */
  readFile(path: string, encoding?: string): Promise<FileContents>;
  /** Writes in `format`, UTF-8 if none; rejects a character it cannot hold. */
  writeFile(
    path: string,
    contents: string,
    format?: TextFormat,
  ): Promise<{ modified: number | null }>;
  /** Creates an empty file; rejects if the path already exists. */
  createFile(path: string): Promise<void>;
  createDir(path: string): Promise<void>;
  /** Modification times, `null` for files that do not exist. */
  statFiles(paths: string[]): Promise<(number | null)[]>;
  isDirectory(path: string): Promise<boolean>;
  listDir(path: string): Promise<DirEntry[]>;
  listFiles(root: string): Promise<FileList>;
  searchFiles(root: string, query: SearchQuery): Promise<SearchResults>;
  /** Replaces on the chosen lines of `text`. */
  replaceText(
    text: string,
    query: SearchQuery,
    replacement: string,
    lines: ChosenLine[],
  ): Promise<Replaced>;
  /** Replaces on the chosen lines of files on disk. */
  replaceFiles(
    query: SearchQuery,
    replacement: string,
    files: ChosenFile[],
  ): Promise<ReplaceReport>;
  settingsPath(): Promise<string>;
  /** Gives the menu its shortcuts, by command id. */
  setShortcuts(shortcuts: Readonly<Record<string, string>>): Promise<void>;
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
  /** Commits the files of `request`; resolves with Git's summary line. */
  gitCommit(folder: string, request: CommitRequest): Promise<string>;
  /** Throws away the changes to `paths` (relative to the repository root). */
  gitRollback(folder: string, paths: string[]): Promise<void>;
  /** Stages `paths` (relative to the repository root). */
  gitStage(folder: string, paths: string[]): Promise<void>;
  /** The last commit's message; `null` before the first commit. */
  gitHeadMessage(folder: string): Promise<string | null>;
  gitBranches(folder: string): Promise<BranchInfo[]>;
  gitCheckout(folder: string, name: string, remote: boolean): Promise<void>;
  gitCreateBranch(folder: string, name: string, start: string | null): Promise<void>;
  gitRenameBranch(folder: string, from: string, to: string): Promise<void>;
  gitDeleteBranch(folder: string, name: string, force: boolean): Promise<void>;
  gitMerge(folder: string, name: string): Promise<string>;
  gitRebase(folder: string, onto: string): Promise<string>;
  /** The merge or rebase in progress, if any. */
  gitOperation(folder: string): Promise<"merge" | "rebase" | null>;
  /** Gives up the merge or rebase in progress. */
  gitAbort(folder: string): Promise<void>;
  gitStashPush(folder: string, message: string, includeUntracked: boolean): Promise<string>;
  gitStashList(folder: string): Promise<StashEntry[]>;
  gitStashApply(folder: string, index: number, pop: boolean): Promise<string>;
  gitFetch(folder: string): Promise<string>;
  gitPull(folder: string): Promise<string>;
  gitPush(folder: string): Promise<string>;
  /** Subjects of the commits a push would send. */
  gitOutgoing(folder: string): Promise<string[]>;
  /** Answers a password question of a fetch, pull or push; `null` declines. */
  /** Opens a web or mail address in the system's browser. */
  openUrl(url: string): Promise<void>;
  /** An image file as a `data:` address. */
  readImage(path: string): Promise<string>;
  gitAskpassReply(id: number, answer: string | null): Promise<void>;
  /** Stops the fetch, pull or push running in `folder`. */
  gitCancel(folder: string): Promise<void>;
  gitLog(folder: string, query: LogQuery): Promise<GitCommit[]>;
  gitCommitChanges(folder: string, hash: string): Promise<FileChange[]>;
  gitDiffNames(folder: string, from: string, to: string): Promise<FileChange[]>;
  /** `path` (relative to the repository root) at `rev`; `null` if it did not exist. */
  gitShowFile(folder: string, rev: string, path: string): Promise<string | null>;
  /** A file's path relative to its repository root. */
  gitRelativePath(path: string): Promise<string>;
  /** Who last changed each line of `path`, as it would be with `text`. */
  gitBlame(path: string, text: string): Promise<Blame>;
  /** What change markers compare `path` against, or `null` for no markers. */
  gitBaseText(path: string): Promise<string | null>;
  /** Whether `folder` is in a Git repository, and its status if so. */
  gitStatus(folder: string): Promise<GitDetection>;
  /** `path` as of the last Git commit. */
  gitHeadVersion(path: string): Promise<string>;
  /** The diff or merge this window was opened for, if any. */
  takeExternalRequest(): Promise<ExternalRequest | null>;
  /** Reports the end of an external diff or merge; `ok` means a merge was saved. */
  finishExternalRequest(id: number, ok: boolean): Promise<void>;
}

/** An entry of a context menu. */
export type MenuItem =
  | { label: string; action: () => void; enabled?: boolean; checked?: boolean }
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

/** Commit message drafts, kept per repository so they survive restarts. */
export interface Drafts {
  load(root: string): string;
  save(root: string, message: string): void;
}

export interface Clipboard {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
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
  /** What the file is read and written as. */
  encoding?: string;
  /** The tab has a file, which can be read as text or as bytes. */
  switchable?: boolean;
  /** Set for a file edited as bytes. */
  hex?: { offset: number; length: number; insert: boolean };
}

export interface SymbolList {
  symbols: (Location & { name: string; kind: string; depth: number })[];
  /** The one the cursor is in. */
  current: number;
  /** The file was too large to read in the time allowed. */
  partial: boolean;
}

export interface EditorPort {
  open(
    id: string,
    content: string,
    fileName: string | null,
    view: ViewState | null,
    readOnly?: boolean,
    /** Edit the text as bytes, one character standing for each. */
    binary?: boolean,
  ): void;
  /** Shows a tab in its pane; without `focus` the keyboard stays put. */
  show(id: string, focus?: boolean): void;
  /** Moves each tab's document to the pane it is now in. */
  arrange(panes: readonly [readonly string[], readonly string[]]): void;
  /** Makes `id`, opened with the text of `of`, a second view of it. */
  link(id: string, of: string): void;
  close(id: string): void;
  getText(id: string): string;
  /** The first `length` characters of a tab's text: cheap however long the text is. */
  getTextStart(id: string, length: number): string;
  getViewState(id: string): ViewState;
  setFileName(id: string, fileName: string): void;
  /** Replaces a tab's text with new contents from disk, keeping it undoable. */
  replaceText(id: string, content: string): void;
  /** Draws a tab's Markdown formatted while it is edited, or as plain text. */
  setLive(id: string, live: boolean): void;
  /** Formats the selection of the active tab's Markdown. */
  format(action: FormatAction): void;
  /** The formatting at the cursor; `null` with no tab. */
  formatState(): FormatState | null;
  /** The address of the link at the cursor, empty if there is none. */
  linkUrl(): string;
  /** Zooms this window's text, in font-size steps from the settings. */
  setZoom(steps: number): void;
  /** Changes a tab's text as if the user had typed it (marks it unsaved). */
  editText(id: string, content: string): void;
  /**
   * Sets the text change markers compare tab `id` against (its last
   * committed text); `null` shows no markers.
   */
  setChangeBase(id: string, base: string | null): void;
  /** Moves the cursor to the next (or previous) change since the last commit. */
  goToChange(direction: 1 | -1): void;
  /** Shows or hides who last changed each line. */
  toggleBlame(): void;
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
  /** The active tab's symbols; `null` if its kind of file has none to read. */
  symbols(): SymbolList | null;
  focus(): void;
}

export interface TabView {
  id: string;
  title: string;
  tooltip: string;
  dirty: boolean;
  deleted: boolean;
  /** Set for a tab in the second pane. */
  pane?: 1;
}

export interface TabBarPort {
  /** `otherActiveId` is the tab on screen in the pane without the focus. */
  render(tabs: TabView[], activeId: string | null, otherActiveId?: string | null): void;
}

export interface PaneLayout {
  split: boolean;
  focused: 0 | 1;
  /** One above the other, not side by side. */
  down: boolean;
  /** The first pane's percentage; `null` halves the space. */
  share: number | null;
}

export interface PanesPort {
  render(layout: PaneLayout): void;
}

export type InlineStyle = "strong" | "emphasis" | "strike" | "code";
export type BlockStyle =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "bullet"
  | "ordered"
  | "task"
  | "quote"
  | "code";
export type ListAction = "indent" | "outdent" | "up" | "down";
export type InsertKind = "table" | "code" | "rule";

/** A formatting action of live Markdown; an empty link address removes it. */
export type FormatAction =
  | { kind: "inline"; style: InlineStyle }
  | { kind: "block"; style: BlockStyle }
  | { kind: "link"; url: string }
  | { kind: "list"; action: ListAction }
  | { kind: "insert"; what: InsertKind }
  | { kind: "image"; src: string; alt: string };

export interface FormatState {
  block: BlockStyle;
  inline: InlineStyle[];
  link: boolean;
  /** In a list item. */
  list: boolean;
  /** In a table cell, which takes inline formatting only. */
  cell: boolean;
  readOnly: boolean;
}

export interface PreviewPort {
  /** Shows the rendered Markdown of tab `id` over the editor. */
  show(id: string, html: string, focus?: boolean): void;
  hide(): void;
  /** Scrolls to the heading with anchor `id`. */
  reveal(id: string): void;
}

export interface MarkdownBarState {
  mode: "source" | "live" | "preview";
  /** The zoom of formatted text: 1 is normal. */
  scale: number;
  /** The width of the formatted page; see `PAGE_WIDTH`. */
  width: number;
  /** The formatting at the cursor, in live mode. */
  format: FormatState | null;
}

export interface MarkdownBarPort {
  /** `null` hides the bar. */
  render(state: MarkdownBarState | null): void;
}

export interface StatusBarPort {
  render(status: StatusInfo | null): void;
}

export interface WindowPort {
  setTitle(title: string): void;
}

/** What the outline view shows: a list of symbols, or why there is none. */
export interface OutlineState {
  list: SymbolList | null;
  message: string | null;
}
