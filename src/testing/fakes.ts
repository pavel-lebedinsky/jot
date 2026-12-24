// In-memory fakes of the ports, shared by the controller tests.

import { vi } from "vitest";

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
  SearchResults,
  ViewState,
} from "../core/types";
import { DEFAULT_WORKSPACE } from "../core/types";
import type {
  Backend,
  Dialogs,
  EditorPort,
  Location,
  StatusInfo,
  SymbolList,
  TextRange,
  FormatAction,
  FormatState,
} from "../ports";
import type { PickerPort, PickItem, SidebarPort } from "../workspace";

/** A disk with modification times, plus the session store. */
export class FakeBackend implements Backend {
  session: RestoredSession = { tabs: [], activeTabId: null, workspace: DEFAULT_WORKSPACE };
  readonly files = new Map<string, FileContents>();
  readonly dirs = new Set<string>();
  readonly buffers = new Map<string, string>();
  readonly manifests: Manifest[] = [];
  folderFiles: string[] = [];
  private clock = 1000;

  windowFlushed = vi.fn(() => Promise.resolve());
  newWindow = vi.fn(() => Promise.resolve());
  closeWindow = vi.fn(() => Promise.resolve());
  reopenClosedWindow = vi.fn(() => Promise.resolve());
  openFolder = vi.fn<(folder: string, replaceBlank: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  );
  closeFolder = vi.fn(() => Promise.resolve());
  revealInFileManager = vi.fn(() => Promise.resolve());
  searchFiles = vi.fn(() =>
    Promise.resolve<SearchResults>({ files: [], matchCount: 0, truncated: false }),
  );
  replaceText = vi.fn((text: string) => Promise.resolve({ text, count: 0, changed: 0 }));
  replaceFiles = vi.fn(() => Promise.resolve({ count: 0, files: 0, skipped: [] }));
  takeLaunchPaths = vi.fn(() => Promise.resolve<string[]>([]));
  gitHeadVersion = vi.fn((path: string) =>
    Promise.reject<string>(new Error(`${path} is not in a Git repository`)),
  );
  gitCommit = vi.fn<(folder: string, request: CommitRequest) => Promise<string>>(() =>
    Promise.resolve("[main abc1234] message"),
  );
  gitRollback = vi.fn<(folder: string, paths: string[]) => Promise<void>>(() => Promise.resolve());
  gitStage = vi.fn<(folder: string, paths: string[]) => Promise<void>>(() => Promise.resolve());
  gitHeadMessage = vi.fn<(folder: string) => Promise<string | null>>(() => Promise.resolve(null));
  gitBranches = vi.fn<(folder: string) => Promise<BranchInfo[]>>(() => Promise.resolve([]));
  gitCheckout = vi.fn<(folder: string, name: string, remote: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  );
  gitCreateBranch = vi.fn<(folder: string, name: string, start: string | null) => Promise<void>>(
    () => Promise.resolve(),
  );
  gitRenameBranch = vi.fn<(folder: string, from: string, to: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  gitDeleteBranch = vi.fn<(folder: string, name: string, force: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  );
  gitMerge = vi.fn<(folder: string, name: string) => Promise<string>>(() => Promise.resolve(""));
  gitRebase = vi.fn<(folder: string, onto: string) => Promise<string>>(() => Promise.resolve(""));
  gitOperation = vi.fn<(folder: string) => Promise<"merge" | "rebase" | null>>(() =>
    Promise.resolve(null),
  );
  gitAbort = vi.fn<(folder: string) => Promise<void>>(() => Promise.resolve());
  gitStashPush = vi.fn<(f: string, message: string, untracked: boolean) => Promise<string>>(() =>
    Promise.resolve(""),
  );
  gitStashList = vi.fn<(folder: string) => Promise<StashEntry[]>>(() => Promise.resolve([]));
  gitStashApply = vi.fn<(folder: string, index: number, pop: boolean) => Promise<string>>(() =>
    Promise.resolve(""),
  );
  gitFetch = vi.fn<(folder: string) => Promise<string>>(() => Promise.resolve(""));
  gitPull = vi.fn<(folder: string) => Promise<string>>(() => Promise.resolve(""));
  gitPush = vi.fn<(folder: string) => Promise<string>>(() => Promise.resolve(""));
  gitOutgoing = vi.fn<(folder: string) => Promise<string[]>>(() => Promise.resolve([]));
  openUrl = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  readImage = vi.fn<(path: string) => Promise<string>>(() =>
    Promise.resolve("data:image/png;base64,"),
  );
  gitAskpassReply = vi.fn<(id: number, answer: string | null) => Promise<void>>(() =>
    Promise.resolve(),
  );
  gitCancel = vi.fn<(folder: string) => Promise<void>>(() => Promise.resolve());
  gitLog = vi.fn<(folder: string, query: LogQuery) => Promise<GitCommit[]>>(() =>
    Promise.resolve([]),
  );
  gitCommitChanges = vi.fn<(folder: string, hash: string) => Promise<FileChange[]>>(() =>
    Promise.resolve([]),
  );
  gitDiffNames = vi.fn<(folder: string, from: string, to: string) => Promise<FileChange[]>>(() =>
    Promise.resolve([]),
  );
  gitShowFile = vi.fn<(folder: string, rev: string, path: string) => Promise<string | null>>(() =>
    Promise.resolve(null),
  );
  gitRelativePath = vi.fn<(path: string) => Promise<string>>((path) =>
    Promise.resolve(path.replace(/^\/p\//, "")),
  );
  gitBlame = vi.fn<(path: string, text: string) => Promise<Blame>>(() =>
    Promise.resolve({ commits: [], lines: [] }),
  );
  gitBaseText = vi.fn<(path: string) => Promise<string | null>>(() => Promise.resolve(null));
  gitStatus = vi.fn<(folder: string) => Promise<GitDetection>>(() =>
    Promise.resolve({ kind: "notRepository" }),
  );
  compareFolders = vi.fn((roots: string[]) =>
    Promise.resolve<FolderComparison>({ files: [], truncated: roots.length === 0 }),
  );
  takeExternalRequest = vi.fn(() => Promise.resolve<ExternalRequest | null>(null));
  finishExternalRequest = vi.fn<(id: number, ok: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  );

  /** Writes a file as another program would. */
  touch(path: string, content: string): void {
    this.files.set(path, { content, modified: ++this.clock });
  }

  remove(path: string): void {
    this.files.delete(path);
  }

  get lastManifest(): Manifest | undefined {
    return this.manifests.at(-1);
  }

  restoreSession = () => Promise.resolve(this.session);

  saveBuffer(id: string, contents: string): Promise<void> {
    this.buffers.set(id, contents);
    return Promise.resolve();
  }

  saveManifest(manifest: Manifest): Promise<void> {
    this.manifests.push(manifest);
    return Promise.resolve();
  }

  readFile(path: string, encoding?: string): Promise<FileContents> {
    const file = this.files.get(path);
    return file === undefined
      ? Promise.reject(Object.assign(new Error(`${path}: not found`), { kind: "notFound" }))
      : // Asked for as text in some encoding, it is that.
        Promise.resolve({ ...file, ...(encoding && encoding !== "binary" && { encoding }) });
  }

  writeFile(path: string, contents: string): Promise<{ modified: number | null }> {
    this.touch(path, contents);
    return Promise.resolve({ modified: this.clock });
  }

  createDir(path: string): Promise<void> {
    if (this.dirs.has(path) || this.files.has(path)) {
      return Promise.reject(new Error(`${path}: already exists`));
    }
    this.dirs.add(path);
    return Promise.resolve();
  }

  createFile(path: string): Promise<void> {
    if (this.files.has(path) || this.dirs.has(path)) {
      return Promise.reject(new Error(`${path}: already exists`));
    }
    this.touch(path, "");
    return Promise.resolve();
  }

  statFiles(paths: string[]): Promise<(number | null)[]> {
    return Promise.resolve(paths.map((path) => this.files.get(path)?.modified ?? null));
  }

  isDirectory(path: string): Promise<boolean> {
    return Promise.resolve(this.dirs.has(path));
  }

  listDir(): Promise<DirEntry[]> {
    return Promise.resolve([]);
  }

  listFiles(): Promise<FileList> {
    return Promise.resolve({ files: this.folderFiles, truncated: false });
  }

  shortcuts: Readonly<Record<string, string>> = {};

  setShortcuts(shortcuts: Readonly<Record<string, string>>): Promise<void> {
    this.shortcuts = shortcuts;
    return Promise.resolve();
  }

  settingsPath(): Promise<string> {
    return Promise.resolve("/config/settings.json");
  }
}

export class FakeEditor implements EditorPort {
  readonly texts = new Map<string, string>();
  readonly fileNames = new Map<string, string | null>();
  readonly views = new Map<string, ViewState>();
  readonly revealed: [string, Location][] = [];
  shown: string | null = null;
  /** Selections by tab, as offsets into the tab's text. */
  readonly selections = new Map<string, { from: number; to: number }>();
  /** Wired to App.onTextChanged by the test. */
  onChange: (id: string) => void = () => {};

  /** The tabs opened read-only. */
  readonly readOnly = new Set<string>();
  /** The tabs in the hex editor. */
  readonly binary = new Set<string>();

  open(
    id: string,
    content: string,
    fileName: string | null,
    view: ViewState | null,
    readOnly = false,
    binary = false,
  ): void {
    if (readOnly) this.readOnly.add(id);
    if (binary) this.binary.add(id);
    else this.binary.delete(id);
    this.texts.set(id, content);
    this.fileNames.set(id, fileName);
    this.views.set(id, view ?? { selection: { anchor: 0, head: 0 }, scrollAnchor: 0 });
  }
  show(id: string, focus = true): void {
    if (focus) this.shown = id;
  }
  panes: readonly [readonly string[], readonly string[]] = [[], []];
  /** Second views, by id, naming the tab they copy. */
  readonly links = new Map<string, string>();
  link(id: string, of: string): void {
    this.links.set(id, of);
  }
  arrange(panes: readonly [readonly string[], readonly string[]]): void {
    this.panes = panes;
  }
  clear(): void {
    this.shown = null;
  }
  /** What each tab's change markers compare against. */
  readonly changeBases = new Map<string, string | null>();
  setChangeBase(id: string, base: string | null): void {
    this.changeBases.set(id, base);
  }
  /** The tabs drawn as live Markdown. */
  readonly live = new Set<string>();
  setLive(id: string, live: boolean): void {
    if (live) this.live.add(id);
    else this.live.delete(id);
  }
  readonly formats: FormatAction[] = [];
  formatting: FormatState = {
    block: "text",
    inline: [],
    link: false,
    list: false,
    cell: false,
    readOnly: false,
  };
  url = "";
  format(action: FormatAction): void {
    this.formats.push(action);
  }
  formatState(): FormatState | null {
    return this.shown === null ? null : this.formatting;
  }
  linkUrl(): string {
    return this.url;
  }
  zoom = 0;
  setZoom(steps: number): void {
    this.zoom = steps;
  }
  goToChange = vi.fn();
  getSelection(id: string): TextRange | null {
    const range = this.selections.get(id);
    if (!range || range.from === range.to) return null;
    return { ...range, text: this.getText(id).slice(range.from, range.to) };
  }
  replaceRange = vi.fn((id: string, from: number, to: number, text: string) => {
    const current = this.getText(id);
    this.type(id, current.slice(0, from) + text + current.slice(to));
  });
  selectAll = vi.fn();
  close(id: string): void {
    this.texts.delete(id);
  }
  getText(id: string): string {
    return this.texts.get(id) ?? "";
  }
  getTextStart(id: string, length: number): string {
    return (this.texts.get(id) ?? "").slice(0, length);
  }
  getViewState(id: string): ViewState {
    return this.views.get(id) ?? { selection: null, scrollAnchor: null };
  }
  setFileName(id: string, fileName: string): void {
    this.fileNames.set(id, fileName);
  }
  replaceText = vi.fn((id: string, content: string) => {
    this.texts.set(id, content);
  });
  editText = vi.fn((id: string, content: string) => {
    this.type(id, content);
  });
  reveal(id: string, location: Location): void {
    this.revealed.push([id, location]);
  }
  getStatus(): StatusInfo | null {
    return null;
  }
  toggleBlame = vi.fn();
  undo = vi.fn();
  redo = vi.fn();
  find = vi.fn();
  symbolList: SymbolList | null = null;
  symbols = () => this.symbolList;
  goToLine = vi.fn();
  focus = vi.fn();

  /** Simulates the user typing into tab `id`. */
  type(id: string, text: string): void {
    this.texts.set(id, text);
    this.onChange(id);
  }
}

export type FakeDialogs = { [K in keyof Dialogs]: ReturnType<typeof vi.fn> & Dialogs[K] };

export function fakeDialogs(): FakeDialogs {
  return {
    pickFilesToOpen: vi.fn(() => Promise.resolve<string[]>([])),
    pickFolder: vi.fn(() => Promise.resolve<string | null>(null)),
    pickFile: vi.fn(() => Promise.resolve<string | null>(null)),
    pickSavePath: vi.fn(() => Promise.resolve<string | null>(null)),
    confirmDiscard: vi.fn(() => Promise.resolve(true)),
    confirmReload: vi.fn(() => Promise.resolve(true)),
    showError: vi.fn(() => Promise.resolve()),
    showInfo: vi.fn(() => Promise.resolve()),
    confirm: vi.fn(() => Promise.resolve(true)),
  };
}

export class FakeSidebar implements SidebarPort {
  visible = false;
  width: number | null = null;
  folder: string | null = null;
  view: string | null = null;
  activePath: string | null = null;
  replaceShown = 0;
  outlineShown = false;
  renderOutline(): void {}
  readonly expandedDirs: string[] = [];
  expand(dir: string): void {
    this.expandedDirs.push(dir);
  }
  showReplace(): void {
    this.replaceShown += 1;
  }
  setVisible(visible: boolean): void {
    this.visible = visible;
  }
  setWidth(width: number | null): void {
    this.width = width;
  }
  setFolder(folder: string | null): void {
    this.folder = folder;
  }
  showView(view: string): void {
    this.view = view;
  }
  setActivePath(path: string | null): void {
    this.activePath = path;
  }
  refresh = vi.fn();
}

/** A picker that records what it offered and answers with `choose`. */
export class FakePicker implements PickerPort {
  offered: PickItem<unknown>[] = [];
  choose: (items: PickItem<unknown>[]) => unknown = () => null;
  /** Answers for the next picks, in order; used before `choose`. */
  script: ((items: PickItem<unknown>[]) => unknown)[] = [];
  /** The placeholder of every pick and ask, in order. */
  prompts: string[] = [];
  /** Answers for the next asks, in order. */
  typed: (string | null)[] = [];

  pick<T>(options: { placeholder: string; items: PickItem<T>[] }): Promise<T | null> {
    this.offered = options.items;
    this.prompts.push(options.placeholder);
    const answer = this.script.shift() ?? this.choose;
    return Promise.resolve(answer(options.items) as T | null);
  }

  /** The prompts that asked for hidden input. */
  readonly secrets: string[] = [];

  ask(options: {
    placeholder: string;
    initial?: string;
    secret?: boolean;
  }): Promise<string | null> {
    if (options.secret) this.secrets.push(options.placeholder);
    this.prompts.push(options.placeholder);
    return Promise.resolve(this.typed.shift() ?? null);
  }
}
