// The application controller: owns the tab list and coordinates the editor,
// tab bar, backend and session persistence. It depends only on the ports in
// `ports.ts`, so it runs unchanged in tests with fakes.

import { diskStatus } from "./core/disk";
import { BINARY, formatLabel, PLAIN, type TextFormat, UTF_8 } from "./core/encodings";
import type { MarkdownMode } from "./core/markdown";
import { SessionPersister } from "./core/persister";
import { type Tab, TabList, type Pane, type TabPatch } from "./core/tabs";
import { basename, errorMessage, joinPath, TITLE_SCAN, tabTitle, versionTitle } from "./core/text";
import {
  DEFAULT_WORKSPACE,
  type FileContents,
  type FileVersion,
  MANIFEST_VERSION,
  type Manifest,
  type RestoredSession,
  type RestoredTab,
  type WorkspaceState,
} from "./core/types";
import type {
  Backend,
  Dialogs,
  EditorPort,
  Location,
  StatusBarPort,
  PanesPort,
  TabBarPort,
  WindowPort,
} from "./ports";

export interface AppDeps {
  backend: Backend;
  dialogs: Dialogs;
  editor: EditorPort;
  tabBar: TabBarPort;
  panes?: PanesPort;
  statusBar: StatusBarPort;
  window: WindowPort;
}

export interface AppOptions {
  /** Longest time an edit waits before it is saved to the session. */
  persistDelayMs?: number;
  newId?: () => string;
}

export interface OpenTab {
  id: string;
  title: string;
  path: string | null;
  /** Set for a tab showing an old version of a file. */
  readOnly?: true;
  /** The name that tells the file's type; `null` for an unsaved tab. */
  fileName: string | null;
  /** The file whose folder relative links start from, if any. */
  documentPath: string | null;
  markdownMode: MarkdownMode;
}

export const DEFAULT_PERSIST_DELAY_MS = 300;

export class App {
  private readonly tabs: TabList;
  private readonly persister: SessionPersister;
  private readonly savedListeners: ((path: string) => void)[] = [];
  private readonly activeListeners: ((path: string | null) => void)[] = [];
  private readonly editedListeners: ((id: string) => void)[] = [];
  private readonly openedListeners: ((tab: OpenTab) => void)[] = [];
  private workspaceState: WorkspaceState = DEFAULT_WORKSPACE;
  private started = false;
  private checkingDisk = false;

  constructor(
    private readonly deps: AppDeps,
    options: AppOptions = {},
  ) {
    this.tabs = new TabList(options.newId);
    this.persister = new SessionPersister(
      deps.backend,
      {
        manifest: () => this.manifest(),
        unsavedContent: (id) => (this.tabs.get(id)?.dirty ? deps.editor.getText(id) : null),
      },
      {
        delayMs: options.persistDelayMs ?? DEFAULT_PERSIST_DELAY_MS,
        onError: (error) => this.reportError(error),
      },
    );
  }

  // ------------------------------------------------------------ session --

  /** Restores the previous session; resolves with its workspace state. */
  async start(): Promise<WorkspaceState> {
    let session: RestoredSession = { tabs: [], activeTabId: null, workspace: DEFAULT_WORKSPACE };
    try {
      session = await this.deps.backend.restoreSession();
    } catch (error) {
      this.reportError(error);
    }

    // A folder window with nothing open shows a hint, not an empty Untitled tab.
    const folderWindow = session.workspace.folder !== null;
    for (const tab of session.tabs) {
      const version = tab.version ?? null;
      if (folderWindow && tab.path === null && !version && !tab.dirty && tab.content === "")
        continue;
      this.tabs.add({
        id: tab.id,
        path: tab.path,
        dirty: tab.dirty,
        diskModified: tab.diskModified,
        version,
        markdownMode: tab.markdownMode ?? null,
        format: formatOf(tab),
        pane: tab.pane === 1 ? 1 : 0,
      });
      this.deps.editor.open(
        tab.id,
        tab.content,
        fileName(version?.path ?? tab.path),
        { selection: tab.selection, scrollAnchor: tab.scrollAnchor },
        version !== null,
        tab.encoding === BINARY,
      );
    }
    for (const tab of session.tabs) this.relink(tab, session.tabs);
    // A pane whose tabs did not come back is not kept.
    this.tabs.settle();
    const { sidebarOutline, ...workspace } = session.workspace;
    this.workspaceState = sidebarOutline ? { ...workspace, sidebarView: "outline" } : workspace;
    const restoredActive =
      session.activeTabId === null ? undefined : this.tabs.get(session.activeTabId)?.id;
    const activeId = restoredActive ?? this.tabs.all[0]?.id;
    this.started = true;
    const other = session.otherActiveTabId;
    // First, so that the focused pane's tab is the one activated last.
    if (other && this.tabs.get(other)) this.tabs.activate(other);
    if (activeId !== undefined) {
      this.activate(activeId);
    } else if (folderWindow) {
      this.deps.editor.clear();
      this.render();
    } else {
      this.newTab();
    }
    return this.workspaceState;
  }

  /**
   * Joins a restored second view to its first, but only if their texts agree:
   * otherwise both stay as tabs of their own, and nothing typed is lost.
   */
  private relink(tab: RestoredTab, all: readonly RestoredTab[]): void {
    const of = all.find((other) => other.id === tab.linkedTo);
    const [second, first] = [this.tabs.get(tab.id), of && this.tabs.get(of.id)];
    if (!of || !second || !first || first.pane === second.pane) return;
    if (of.content !== tab.content || of.path !== tab.path) return;
    this.tabs.link(tab.id, of.id);
    this.deps.editor.link(tab.id, of.id);
  }

  get workspace(): WorkspaceState {
    return this.workspaceState;
  }

  /** Records workspace changes (open folder, sidebar) in the session. */
  updateWorkspace(patch: Partial<WorkspaceState>): void {
    this.workspaceState = { ...this.workspaceState, ...patch };
    this.persister.stateChanged();
  }

  /** Writes everything pending to the session, e.g. before the window closes. */
  async flush(): Promise<void> {
    // Before start() finishes there is no state worth saving, and saving
    // an empty manifest would wipe the previous session.
    if (this.started) await this.persister.flush();
  }

  /** True when the window shows nothing worth keeping: no folder, no files, no text. */
  get isBlank(): boolean {
    return (
      this.workspaceState.folder === null &&
      this.tabs.all.every(
        (tab) =>
          tab.path === null &&
          !tab.version &&
          !tab.dirty &&
          this.deps.editor.getText(tab.id) === "",
      )
    );
  }

  // -------------------------------------------------------------- tabs --

  get activePath(): string | null {
    return this.tabs.active?.path ?? null;
  }

  get activeTab(): OpenTab | null {
    const tab = this.tabs.active;
    return tab ? this.describe(tab) : null;
  }

  /** Whether the file open at `path` has edits that are not saved. */
  hasUnsavedChanges(path: string): boolean {
    return this.tabs.findByPath(path)?.dirty ?? false;
  }

  /** False in a folder window whose tabs were all closed. */
  get hasTabs(): boolean {
    return this.tabs.all.length > 0;
  }

  get openTabs(): OpenTab[] {
    return this.tabs.all.map((tab) => this.describe(tab));
  }

  newTab(): void {
    this.addTab(null, "", null, PLAIN);
  }

  // ------------------------------------------------------------- panes --

  get focusedPane(): Pane {
    return this.tabs.focusedPane;
  }

  /** The tab on screen in `pane`. */
  paneTab(pane: Pane): OpenTab | null {
    const id = this.tabs.activeIn(pane);
    const tab = id === null ? undefined : this.tabs.get(id);
    return tab ? this.describe(tab) : null;
  }

  focusPane(pane: Pane): void {
    const id = this.tabs.activeIn(pane);
    if (pane !== this.tabs.focusedPane && id !== null) this.activate(id);
  }

  focusOtherPane(): void {
    this.focusPane(this.tabs.focusedPane === 0 ? 1 : 0);
  }

  /**
   * Splits the view, taking the active tab to the new pane, or a new tab if it
   * is the only one. An already split view is only turned.
   */
  split(down: boolean): void {
    const id = this.tabs.activeId;
    if (id === null) return;
    this.updateWorkspace({ splitDown: down });
    if (this.tabs.split) this.activate(id);
    else if (this.tabs.all.length > 1) this.moveToOtherPane();
    else this.addTab(null, "", null, PLAIN, 1);
  }

  /** Moves the active tab across, splitting the view if it is not split. */
  moveToOtherPane(): void {
    const tab = this.tabs.active;
    if (!tab || this.tabs.all.length < 2) return;
    this.tabs.moveToPane(tab.id, tab.pane === 0 ? 1 : 0);
    this.mergeViews(tab.id);
  }

  /** A tab dragged to `pane`, before the tab `before` or last. */
  dropTab(id: string, pane: Pane, before: string | null): void {
    if (!this.tabs.get(id)) return;
    this.tabs.place(id, pane, before);
    this.mergeViews(id);
  }

  /** Shows the active tab's document in the other pane too. */
  openInBothPanes(): void {
    const tab = this.tabs.active;
    if (!tab) return;
    const twin = this.tabs.twinOf(tab.id);
    if (twin) {
      this.activate(twin.id);
      return;
    }
    if (tab.version || tab.format.encoding === BINARY) {
      void this.deps.dialogs.showInfo("Only a text file or an unsaved tab can be in both panes.");
      return;
    }
    const { id, path } = tab;
    const text = this.deps.editor.getText(id);
    const view = this.deps.editor.getViewState(id);
    const pane = tab.pane === 0 ? 1 : 0;
    const copy = this.tabs.add({ path, dirty: false, pane, markdownMode: "source" });
    this.tabs.link(copy.id, id);
    this.deps.editor.open(copy.id, text, fileName(path), view);
    this.deps.editor.link(copy.id, id);
    this.activate(copy.id);
    this.persister.contentChanged(copy.id);
    for (const listener of this.openedListeners) listener(this.describe(copy));
  }

  /** A pane needs only one view of a document: `id` stays. */
  private mergeViews(id: string): void {
    this.tabs.activate(id);
    const twin = this.tabs.twinOf(id);
    if (twin && twin.pane === this.tabs.get(id)?.pane) this.removeTab(twin.id);
    this.activate(id);
  }

  /** The first pane's percentage of the split view. */
  resizePanes(share: number | null): void {
    this.updateWorkspace({ splitShare: share });
    this.renderPanes();
  }

  /** Shows an old version of a file in a read-only tab, opening it once. */
  openVersion(version: FileVersion, content: string): void {
    const existing = this.tabs.all.find(
      (tab) =>
        tab.version?.root === version.root &&
        tab.version.rev === version.rev &&
        tab.version.path === version.path,
    );
    if (existing) {
      this.activate(existing.id);
      return;
    }
    const replaceable = this.blankActiveTab();
    const tab = this.tabs.add({ path: null, dirty: false, version });
    this.deps.editor.open(tab.id, content, fileName(version.path), null, true);
    this.activate(tab.id);
    if (replaceable) this.removeTab(replaceable);
  }

  /** Shows the active tab's Markdown another way. */
  setMarkdownMode(mode: MarkdownMode): void {
    const id = this.tabs.activeId;
    if (id === null) return;
    this.updateTab(id, { markdownMode: mode });
    this.persister.stateChanged();
  }

  selectTab(id: string): void {
    if (id !== this.tabs.activeId) this.activate(id);
  }

  cycleTabs(offset: number): void {
    const id = this.tabs.neighbourOfActive(offset);
    if (id !== null) this.selectTab(id);
  }

  async closeTab(id = this.tabs.activeId): Promise<void> {
    const tab = id === null ? undefined : this.tabs.get(id);
    if (!tab) return;
    // With another view still open, closing this one loses nothing.
    const last = this.tabs.twinOf(tab.id) === undefined;
    if (last && tab.dirty && !(await this.deps.dialogs.confirmDiscard(this.titleOf(tab)))) return;
    this.removeTab(tab.id);
    // A folder window may be left empty; a plain window always has a tab.
    if (this.tabs.all.length === 0 && this.workspaceState.folder === null) this.newTab();
  }

  // ------------------------------------------------------- open & save --

  async openFiles(): Promise<void> {
    for (const path of await this.deps.dialogs.pickFilesToOpen()) {
      await this.openPath(path);
    }
  }

  /** Opens `path` (or switches to it) and optionally selects `location`. */
  async openPath(path: string, location?: Location): Promise<void> {
    const existing = this.tabs.findByPath(path);
    if (existing) {
      this.activate(existing.id);
    } else {
      let file;
      try {
        file = await this.deps.backend.readFile(path);
      } catch (error) {
        this.reportError(error);
        return;
      }
      // The file may have been opened while it was being read.
      const raced = this.tabs.findByPath(path);
      if (raced) {
        this.activate(raced.id);
      } else {
        const replaceable = this.blankActiveTab();
        this.addTab(path, file.content, file.modified, formatOf(file));
        if (replaceable) this.removeTab(replaceable);
      }
    }
    const activeId = this.tabs.activeId;
    if (location && activeId !== null) this.deps.editor.reveal(activeId, location);
  }

  /** Saves the active tab; returns whether it was written. */
  async save(id = this.tabs.activeId): Promise<boolean> {
    const tab = id === null ? undefined : this.tabs.get(id);
    if (!tab || tab.version) return false;
    if (tab.path === null) return this.saveAs(tab.id);
    return this.writeTab(tab.id, tab.path);
  }

  async saveAs(id = this.tabs.activeId): Promise<boolean> {
    const tab = id === null ? undefined : this.tabs.get(id);
    if (!tab) return false;
    const path = await this.deps.dialogs.pickSavePath(tab.path);
    if (path === null) return false;
    // An old version stays as it is: the copy opens in a tab of its own.
    if (tab.version) return this.saveCopy(tab.id, path);
    return this.writeTab(tab.id, path);
  }

  private async saveCopy(id: string, path: string): Promise<boolean> {
    try {
      await this.write(path, this.deps.editor.getText(id), this.formatFor(id));
    } catch (error) {
      this.reportError(error);
      return false;
    }
    for (const listener of this.savedListeners) listener(path);
    await this.openPath(path);
    return true;
  }

  // ------------------------------------------------------------ formats --

  /** What the active tab's file is read and written as; `null` with no tab. */
  get activeFormat(): TextFormat | null {
    return this.tabs.active?.format ?? null;
  }

  /**
   * Reads the active tab's file again: as `encoding` (`binary` for the hex
   * editor), or however it is best read.
   */
  async reopen(encoding?: string): Promise<void> {
    const tab = this.tabs.active;
    if (!tab || tab.version) return;
    if (tab.path === null) {
      void this.deps.dialogs.showInfo("This tab has not been saved to a file yet.");
      return;
    }
    const { id, path } = tab;
    if (tab.dirty && !(await this.deps.dialogs.confirmDiscard(this.titleOf(tab)))) return;
    let file;
    try {
      file = await this.deps.backend.readFile(path, encoding);
    } catch (error) {
      this.reportError(error);
      return;
    }
    if (this.tabs.get(id)?.path !== path) return;
    this.reload(id, file);
    this.updateTab(id, { dirty: false, deleted: false, diskModified: file.modified });
    this.persistText(id);
    this.persister.stateChanged();
  }

  /**
   * Reads the active tab's file as text even if it does not look like it:
   * every byte then stands for some character.
   */
  async reopenAsText(): Promise<void> {
    const path = this.tabs.active?.path;
    if (path === null || path === undefined) return;
    const { backend } = this.deps;
    let encoding: string;
    try {
      const found = (await backend.readFile(path)).encoding ?? UTF_8;
      if (found !== BINARY) encoding = found;
      else {
        encoding = await backend.readFile(path, UTF_8).then(
          () => UTF_8,
          // Has a character for every byte.
          () => "windows-1252",
        );
      }
    } catch (error) {
      this.reportError(error);
      return;
    }
    if (this.tabs.active?.path !== path) return;
    await this.reopen(encoding);
    const { content } = await backend.readFile(path, encoding);
    // The text editor gives a file one kind of line ending when it saves.
    const endings = new Set(content.match(/\r\n|\r|\n/g));
    if (content.includes("\0") || endings.size > 1) {
      void this.deps.dialogs.showInfo(
        "This file is not plain text. Saving it from the text editor can change bytes that look like line breaks; edit bytes in the hex editor.",
      );
    }
  }

  /** Saves the active tab in `format`, which it keeps from then on. */
  async saveWithEncoding(format: TextFormat): Promise<void> {
    const tab = this.tabs.active;
    if (!tab || tab.version) return;
    if (tab.format.encoding === BINARY) {
      void this.deps.dialogs.showInfo("Reopen the file as text before choosing its encoding.");
      return;
    }
    const before = tab.format;
    this.updateTab(tab.id, { format: { encoding: format.encoding, bom: format.bom } });
    this.persister.stateChanged();
    // An unsaved tab is written that way when it gets a file.
    if (tab.path !== null && !(await this.writeTab(tab.id, tab.path))) {
      if (this.tabs.get(tab.id)) this.updateTab(tab.id, { format: before });
    }
  }

  private formatFor(id: string): TextFormat {
    return this.tabs.get(id)?.format ?? PLAIN;
  }

  private write(
    path: string,
    contents: string,
    format: TextFormat,
  ): Promise<{ modified: number | null }> {
    const plain = format.encoding === UTF_8 && !format.bom;
    return this.deps.backend.writeFile(path, contents, plain ? undefined : format);
  }

  /** Puts a file read afresh into its tab, which may change between text and bytes. */
  private reload(id: string, file: FileContents): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const format = formatOf(file);
    const switched = (tab.format.encoding === BINARY) !== (format.encoding === BINARY);
    // Bytes have one view only.
    const twin = this.tabs.twinOf(id);
    if (switched && twin) this.removeTab(twin.id);
    this.tabs.update(id, { format });
    if (!switched) {
      this.deps.editor.replaceText(id, file.content);
      // Already the same text; this gives the other view its line endings.
      if (twin) this.deps.editor.replaceText(twin.id, file.content);
      return;
    }
    const shown = this.tabs.activeIn(this.tabs.get(id)?.pane ?? 0) === id;
    this.deps.editor.close(id);
    this.deps.editor.open(
      id,
      file.content,
      fileName(tab.path),
      null,
      false,
      format.encoding === BINARY,
    );
    if (shown) this.showPanes();
    for (const listener of this.openedListeners) listener(this.describe(tab));
  }

  /** Saves every tab with unsaved changes that has a file. */
  async saveAll(): Promise<void> {
    for (const tab of this.tabs.all.filter((t) => t.dirty && t.path !== null && !t.linkedTo)) {
      await this.save(tab.id);
    }
  }

  /** Calls `listener` with the path of every file saved. */
  onFileSaved(listener: (path: string) => void): void {
    this.savedListeners.push(listener);
  }

  /** Calls `listener` with every tab opened after the session was restored. */
  onTabOpened(listener: (tab: OpenTab) => void): void {
    this.openedListeners.push(listener);
  }

  /** Calls `listener` with the id of every tab whose text changes. */
  onTextEdited(listener: (id: string) => void): void {
    this.editedListeners.push(listener);
  }

  /** Calls `listener` with the active tab's path whenever the tabs change. */
  onTabsChanged(listener: (activePath: string | null) => void): void {
    this.activeListeners.push(listener);
  }

  // ---------------------------------------------------- editor events --

  /** Called by the editor whenever the user changes a tab's text. */
  onTextChanged(id: string): void {
    const tab = this.tabs.get(id);
    const becameDirty = !tab?.dirty;
    if (becameDirty) this.tabs.update(id, { dirty: true });
    // An unsaved tab is named after its text: redraw when an edit renames it.
    if (becameDirty || (tab.path === null && this.titleOf(tab) !== this.shownTitles.get(id))) {
      this.render();
    }
    this.persistText(id);
    this.renderStatus();
    for (const listener of this.editedListeners) listener(id);
  }

  /** Called by the editor whenever the cursor, selection or scroll position changes. */
  onViewChanged(): void {
    this.persister.stateChanged();
    this.renderStatus();
  }

  // -------------------------------------------------- external changes --

  /**
   * Compares open files with the disk: reloads clean tabs that changed,
   * asks before replacing unsaved edits, and keeps the text of deleted files
   * as unsaved changes so it is not lost.
   */
  async checkDisk(): Promise<void> {
    if (this.checkingDisk || !this.started) return;
    this.checkingDisk = true;
    try {
      const tracked = this.tabs.all.filter((tab) => tab.path !== null && !tab.linkedTo);
      if (tracked.length === 0) return;
      const times = await this.deps.backend.statFiles(tracked.map((tab) => tab.path ?? ""));
      for (const [index, snapshot] of tracked.entries()) {
        const tab = this.tabs.get(snapshot.id);
        // Skip tabs closed or saved elsewhere while we were waiting.
        if (tab?.path !== snapshot.path) continue;
        const current = times[index] ?? null;
        switch (diskStatus(tab, current)) {
          case "baseline":
            this.tabs.update(tab.id, { diskModified: current });
            break;
          case "deleted":
            this.updateTab(tab.id, { deleted: true, dirty: true });
            this.persistText(tab.id);
            break;
          case "changed":
            await this.syncFromDisk(tab.id);
            break;
          case "unchanged":
            break;
        }
      }
    } catch (error) {
      console.warn("cannot check files on disk", error);
    } finally {
      this.checkingDisk = false;
    }
  }

  private async syncFromDisk(id: string): Promise<void> {
    const path = this.tabs.get(id)?.path;
    if (path === null || path === undefined) return;
    let file;
    try {
      // As before, unless the file can no longer be read that way.
      const { encoding } = this.formatFor(id);
      file = await this.deps.backend
        .readFile(path, encoding)
        .catch(() => this.deps.backend.readFile(path));
    } catch (error) {
      console.warn(`cannot reload ${path}`, error);
      return;
    }
    const tab = this.tabs.get(id);
    if (tab?.path !== path) return;

    const synced: TabPatch = { diskModified: file.modified, deleted: false };
    if (file.content === this.deps.editor.getText(id)) {
      this.updateTab(id, { ...synced, dirty: false });
    } else if (!tab.dirty || (await this.deps.dialogs.confirmReload(tabTitle(path)))) {
      this.reload(id, file);
      this.updateTab(id, { ...synced, dirty: false });
    } else {
      // Keep the user's version; saving it will overwrite the file.
      this.updateTab(id, synced);
    }
    this.persistText(id);
  }

  // ----------------------------------------------------------- internal --

  private addTab(
    path: string | null,
    content: string,
    diskModified: number | null,
    format: TextFormat,
    pane?: Pane,
  ): void {
    const tab = this.tabs.add({
      path,
      dirty: false,
      diskModified,
      format,
      ...(pane !== undefined && { pane }),
    });
    const binary = format.encoding === BINARY;
    this.deps.editor.open(tab.id, content, fileName(path), null, false, binary);
    this.activate(tab.id);
    for (const listener of this.openedListeners) {
      listener(this.describe(tab));
    }
  }

  private removeTab(id: string): void {
    const nextId = this.tabs.remove(id);
    this.deps.editor.close(id);
    if (nextId === null) {
      this.deps.editor.clear();
      this.renderPanes();
      this.persister.stateChanged();
      this.render();
    } else {
      this.activate(nextId);
    }
  }

  private activate(id: string): void {
    this.tabs.activate(id);
    this.showPanes();
    this.persister.stateChanged();
    this.render();
  }

  /** Puts each pane's active tab on screen, the focused one last. */
  private showPanes(): void {
    const ids = (pane: Pane) => this.tabs.in(pane).map((tab) => tab.id);
    this.deps.editor.arrange([ids(0), ids(1)]);
    // Before showing: a pane must have its size to scroll to the right line.
    this.renderPanes();
    const other = this.tabs.activeIn(this.tabs.focusedPane === 0 ? 1 : 0);
    if (other !== null) this.deps.editor.show(other, false);
    const active = this.tabs.activeId;
    if (active !== null) this.deps.editor.show(active);
  }

  private renderPanes(): void {
    this.deps.panes?.render({
      split: this.tabs.split,
      focused: this.tabs.focusedPane,
      down: this.workspaceState.splitDown ?? false,
      share: this.workspaceState.splitShare ?? null,
    });
  }

  private describe(tab: Readonly<Tab>): OpenTab {
    const { version, path } = tab;
    const documentPath = version ? joinPath(version.root, version.path) : path;
    const described = {
      id: tab.id,
      title: this.titleOf(tab),
      path,
      documentPath,
      // Bytes have no language, so nothing treats them as Markdown.
      fileName: tab.format.encoding === BINARY ? null : fileName(documentPath),
      markdownMode: tab.markdownMode,
    };
    return version ? { ...described, readOnly: true } : described;
  }

  private titleOf(tab: Tab): string {
    if (tab.version) return versionTitle(tab.version.path, tab.version.rev);
    if (tab.path !== null) return tabTitle(tab.path);
    return tabTitle(null, this.deps.editor.getTextStart(tab.id, TITLE_SCAN));
  }

  /** Saves a tab's text to the session, and that of its other view. */
  private persistText(id: string): void {
    this.persister.contentChanged(id);
    const twin = this.tabs.twinOf(id);
    if (twin) this.persister.contentChanged(twin.id);
  }

  private updateTab(id: string, patch: TabPatch): void {
    this.tabs.update(id, patch);
    this.render();
  }

  private async writeTab(id: string, path: string): Promise<boolean> {
    const contents = this.deps.editor.getText(id);
    let written;
    try {
      written = await this.write(path, contents, this.formatFor(id));
    } catch (error) {
      this.reportError(error);
      return false;
    }
    const tab = this.tabs.get(id);
    if (!tab) return true;
    if (tab.path !== path) {
      this.deps.editor.setFileName(id, basename(path));
      const twin = this.tabs.twinOf(id);
      if (twin) this.deps.editor.setFileName(twin.id, basename(path));
    }
    // Text typed while the write was in flight is still unsaved.
    const dirty = this.deps.editor.getText(id) !== contents;
    this.updateTab(id, { path, dirty, deleted: false, diskModified: written.modified });
    this.persister.stateChanged();
    for (const listener of this.savedListeners) listener(path);
    return true;
  }

  /** The active tab if it is an untouched empty Untitled tab. */
  private blankActiveTab(): string | null {
    const tab = this.tabs.active;
    const blank =
      tab !== undefined &&
      tab.path === null &&
      !tab.version &&
      !tab.dirty &&
      this.deps.editor.getText(tab.id) === "";
    return blank ? tab.id : null;
  }

  private manifest(): Manifest {
    return {
      version: MANIFEST_VERSION,
      activeTabId: this.tabs.activeId,
      ...(this.tabs.split && {
        otherActiveTabId: this.tabs.activeIn(this.tabs.focusedPane === 0 ? 1 : 0),
      }),
      workspace:
        this.workspaceState.sidebarView === "outline"
          ? { ...this.workspaceState, sidebarView: "files", sidebarOutline: true }
          : this.workspaceState,
      tabs: this.tabs.all.map((tab) => ({
        id: tab.id,
        path: tab.path,
        dirty: tab.dirty,
        diskModified: tab.diskModified,
        ...(tab.version && { version: tab.version }),
        ...(tab.markdownMode !== "source" && { markdownMode: tab.markdownMode }),
        ...(tab.format.encoding !== UTF_8 && { encoding: tab.format.encoding }),
        ...(tab.format.bom && { bom: true }),
        ...(tab.pane === 1 && { pane: 1 as const }),
        ...(tab.linkedTo && { linkedTo: tab.linkedTo }),
        ...this.deps.editor.getViewState(tab.id),
      })),
    };
  }

  /** The titles the tab bar shows, to redraw only when one changes. */
  private readonly shownTitles = new Map<string, string>();

  private render(): void {
    this.shownTitles.clear();
    for (const tab of this.tabs.all) this.shownTitles.set(tab.id, this.titleOf(tab));
    this.deps.tabBar.render(
      this.tabs.all.map((tab) => ({
        id: tab.id,
        title: this.shownTitles.get(tab.id) ?? this.titleOf(tab),
        tooltip: tooltipOf(tab),
        dirty: tab.dirty,
        deleted: tab.deleted,
        ...(tab.pane === 1 && { pane: 1 as const }),
      })),
      this.tabs.activeId,
      ...(this.tabs.split ? [this.tabs.activeIn(this.tabs.focusedPane === 0 ? 1 : 0)] : []),
    );
    const active = this.tabs.active;
    // With several windows, the folder name tells them apart.
    const folder = this.workspaceState.folder;
    const parts = [
      active ? `${active.dirty ? "• " : ""}${this.titleOf(active)}` : null,
      folder === null ? null : basename(folder),
      "Jot",
    ];
    this.deps.window.setTitle(parts.filter((part) => part !== null).join(" — "));
    this.renderStatus();
    for (const listener of this.activeListeners) listener(this.activePath);
  }

  private renderStatus(): void {
    const id = this.tabs.activeId;
    const status = id === null ? null : this.deps.editor.getStatus(id);
    const format = this.activeFormat;
    const tab = this.tabs.active;
    const switchable = tab !== undefined && tab.path !== null && !tab.version;
    this.deps.statusBar.render(
      status && format ? { ...status, encoding: formatLabel(format), switchable } : status,
    );
  }

  private reportError(error: unknown): void {
    void this.deps.dialogs.showError(errorMessage(error));
  }
}

function tooltipOf(tab: Readonly<Tab>): string {
  if (tab.version) return `${tab.version.path} at ${tab.version.rev} (read-only)`;
  if (tab.path === null) return tabTitle(null);
  return `${tab.path}${tab.deleted ? " (deleted)" : ""}`;
}

function formatOf(file: { encoding?: string | null; bom?: boolean }): TextFormat {
  return { encoding: file.encoding ?? UTF_8, bom: file.bom ?? false };
}

function fileName(path: string | null): string | null {
  return path === null ? null : basename(path);
}
