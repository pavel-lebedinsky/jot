// In-memory fakes of the ports, shared by the controller tests.

import { vi } from "vitest";

import type {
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
import type { Backend, Dialogs, EditorPort, Location, StatusInfo, TextRange } from "../ports";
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
  takeLaunchPaths = vi.fn(() => Promise.resolve<string[]>([]));
  gitHeadVersion = vi.fn((path: string) =>
    Promise.reject<string>(new Error(`${path} is not in a Git repository`)),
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

  readFile(path: string): Promise<FileContents> {
    const file = this.files.get(path);
    return file === undefined
      ? Promise.reject(Object.assign(new Error(`${path}: not found`), { kind: "notFound" }))
      : Promise.resolve({ ...file });
  }

  writeFile(path: string, contents: string): Promise<{ modified: number | null }> {
    this.touch(path, contents);
    return Promise.resolve({ modified: this.clock });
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

  open(id: string, content: string, fileName: string | null, view: ViewState | null): void {
    this.texts.set(id, content);
    this.fileNames.set(id, fileName);
    this.views.set(id, view ?? { selection: { anchor: 0, head: 0 }, scrollAnchor: 0 });
  }
  show(id: string): void {
    this.shown = id;
  }
  clear(): void {
    this.shown = null;
  }
  /** What each tab's change markers compare against. */
  readonly changeBases = new Map<string, string | null>();
  setChangeBase(id: string, base: string | null): void {
    this.changeBases.set(id, base);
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
  undo = vi.fn();
  redo = vi.fn();
  find = vi.fn();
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

  pick<T>(options: { placeholder: string; items: PickItem<T>[] }): Promise<T | null> {
    this.offered = options.items;
    return Promise.resolve(this.choose(options.items) as T | null);
  }
}
