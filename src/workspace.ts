// The open folder: sidebar, Quick Open, Find in Files, and opening paths
// that arrive from outside the app (Finder, the Dock, drag and drop).

import type { App } from "./app";
import { clampSidebarWidth, collapsesAt } from "./core/layout";
import { basename, errorMessage, joinPath } from "./core/text";
import type { SearchQuery, SearchResults, SidebarView, WorkspaceState } from "./core/types";
import type { Backend, Dialogs, OutlineState } from "./ports";

export interface SidebarPort {
  setVisible(visible: boolean): void;
  /** Width in pixels; `null` restores the default. */
  setWidth(width: number | null): void;
  setFolder(folder: string | null): void;
  showView(view: SidebarView, focus: boolean): void;
  setActivePath(path: string | null): void;
  /** Opens the replace box of the search view. */
  showReplace(): void;
  /** Opens `dir` in the file tree and lists it anew. */
  expand(dir: string): void;
  renderOutline(state: OutlineState): void;
  /** Whether the outline view is on screen. */
  readonly outlineShown: boolean;
  refresh(): void;
}

export interface PickItem<T> {
  label: string;
  detail?: string;
  /** Text the query is matched against; defaults to `label`. */
  filterText?: string;
  value: T;
}

export interface PickerPort {
  pick<T>(options: {
    placeholder: string;
    items: PickItem<T>[];
    /** Which to start on; the whole list is then shown. */
    selected?: number;
  }): Promise<T | null>;
  /** Asks for a line of text; `null` if cancelled. */
  ask(options: {
    placeholder: string;
    initial?: string;
    /** Hides what is typed. */
    secret?: boolean;
    allowEmpty?: boolean;
  }): Promise<string | null>;
}

export interface WorkspaceDeps {
  app: App;
  backend: Pick<
    Backend,
    | "listFiles"
    | "searchFiles"
    | "isDirectory"
    | "openFolder"
    | "closeFolder"
    | "createFile"
    | "createDir"
  >;
  dialogs: Pick<Dialogs, "pickFolder" | "showError">;
  sidebar: SidebarPort;
  picker: PickerPort;
}

type QuickOpenTarget = { tabId: string } | { path: string };

export class Workspace {
  constructor(private readonly deps: WorkspaceDeps) {}

  private get state(): WorkspaceState {
    return this.deps.app.workspace;
  }

  get folder(): string | null {
    return this.state.folder;
  }

  /**
   * Shows the workspace restored with the session. A window without a
   * folder is a plain editor: it has no sidebar at all.
   */
  restore(): void {
    const { folder, sidebarVisible, sidebarView, sidebarWidth } = this.state;
    this.deps.sidebar.setWidth(sidebarWidth);
    this.deps.sidebar.setFolder(folder);
    this.deps.sidebar.showView(sidebarView, false);
    this.deps.sidebar.setVisible(sidebarVisible && folder !== null);
  }

  /**
   * Shows a folder in its own window, with the files it had open last time.
   * If it is already open, that window comes forward; an empty current
   * window is reused instead of being left behind.
   */
  async openFolder(path?: string): Promise<void> {
    const folder = path ?? (await this.deps.dialogs.pickFolder());
    if (folder === null) return;
    try {
      await this.deps.backend.openFolder(folder, this.deps.app.isBlank);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  /** Asks for a name, creates that empty file in `dir`, and opens it. */
  async newFile(dir: string): Promise<void> {
    const path = await this.create(dir, "file", (made) => this.deps.backend.createFile(made));
    if (path !== null) await this.deps.app.openPath(path);
  }

  /** Asks for a name and creates that folder in `dir`. */
  async newFolder(dir: string): Promise<void> {
    await this.create(dir, "folder", (made) => this.deps.backend.createDir(made));
  }

  /** The path made, or `null` if nothing was. */
  private async create(
    dir: string,
    kind: "file" | "folder",
    make: (path: string) => Promise<void>,
  ): Promise<string | null> {
    // Where it will go is said, as the box is far from the row clicked.
    const placeholder = `New ${kind} name (in ${basename(dir)})`;
    const name = (await this.deps.picker.ask({ placeholder }))?.trim();
    if (!name) return null;
    if (/[\\/]/.test(name) || name === "." || name === "..") {
      await this.deps.dialogs.showError(`A ${kind} name cannot contain slashes.`);
      return null;
    }
    const path = joinPath(dir, name);
    try {
      await make(path);
    } catch (error) {
      await this.deps.dialogs.showError(errorMessage(error));
      return null;
    }
    this.deps.sidebar.expand(dir);
    return path;
  }

  /** Puts the folder away with its tabs; an empty window takes this one's place. */
  async closeFolder(): Promise<void> {
    if (this.folder === null) return;
    await this.deps.app.flush();
    await this.deps.backend.closeFolder();
  }

  /** Shows or hides the sidebar; without a folder, offers to open one. */
  async toggleSidebar(): Promise<void> {
    if (this.folder === null) {
      await this.openFolder();
      return;
    }
    this.setSidebarVisible(!this.state.sidebarVisible);
  }

  setSidebarVisible(visible: boolean): void {
    this.deps.app.updateWorkspace({ sidebarVisible: visible });
    this.deps.sidebar.setVisible(visible);
  }

  /**
   * Shows the file tree or search in the sidebar. Both need a folder, so a
   * window without one offers to open a folder instead.
   */
  async setSidebarView(view: SidebarView, focus = false): Promise<void> {
    if (this.folder === null) {
      await this.openFolder();
      return;
    }
    this.deps.app.updateWorkspace({ sidebarView: view, sidebarVisible: true });
    this.deps.sidebar.showView(view, focus);
    this.deps.sidebar.setVisible(true);
  }

  findInFiles(): Promise<void> {
    return this.setSidebarView("search", true);
  }

  async replaceInFiles(): Promise<void> {
    await this.findInFiles();
    // Without a folder there is no search view to open.
    if (this.folder !== null) this.deps.sidebar.showReplace();
  }

  /** An activity bar button: shows its view, or collapses it if already shown. */
  async activateView(view: SidebarView): Promise<void> {
    const { sidebarVisible, sidebarView } = this.state;
    if (sidebarVisible && sidebarView === view) this.setSidebarVisible(false);
    else await this.setSidebarView(view, view !== "files");
  }

  /** The sidebar was dragged to `width`; too narrow means collapse. */
  resizeSidebar(width: number, windowWidth: number): void {
    if (collapsesAt(width)) {
      this.setSidebarVisible(false);
      this.deps.sidebar.setWidth(this.state.sidebarWidth);
      return;
    }
    const clamped = clampSidebarWidth(width, windowWidth);
    this.deps.app.updateWorkspace({ sidebarWidth: clamped });
    this.deps.sidebar.setWidth(clamped);
  }

  resetSidebarWidth(): void {
    this.deps.app.updateWorkspace({ sidebarWidth: null });
    this.deps.sidebar.setWidth(null);
  }

  search(query: SearchQuery): Promise<SearchResults> {
    const folder = this.folder;
    if (folder === null) return Promise.resolve({ files: [], matchCount: 0, truncated: false });
    return this.deps.backend.searchFiles(folder, query);
  }

  /** Go to File: open tabs first, then every file in the folder. */
  async quickOpen(): Promise<void> {
    const items: PickItem<QuickOpenTarget>[] = this.deps.app.openTabs.map((tab) => ({
      label: tab.title,
      detail: tab.path ?? "Unsaved",
      filterText: tab.path ?? tab.title,
      value: { tabId: tab.id },
    }));
    const folder = this.folder;
    if (folder !== null) {
      const open = new Set(this.deps.app.openTabs.map((tab) => tab.path));
      try {
        const list = await this.deps.backend.listFiles(folder);
        for (const relative of list.files) {
          const path = joinPath(folder, relative);
          if (open.has(path)) continue;
          const name = basename(relative);
          items.push({
            label: name,
            detail: relative.slice(0, Math.max(0, relative.length - name.length - 1)),
            filterText: relative,
            value: { path },
          });
        }
      } catch (error) {
        void this.deps.dialogs.showError(errorMessage(error));
      }
    }

    const target = await this.deps.picker.pick({
      placeholder:
        folder === null ? "Go to an open tab (open a folder to search files)" : "Go to file",
      items,
    });
    if (target === null) return;
    if ("tabId" in target) this.deps.app.selectTab(target.tabId);
    else await this.deps.app.openPath(target.path);
  }

  /** Opens files and folders handed to the app from outside. */
  async openExternal(paths: string[]): Promise<void> {
    for (const path of paths) {
      let isDir = false;
      try {
        isDir = await this.deps.backend.isDirectory(path);
      } catch {
        // Let openPath report the problem.
      }
      if (isDir) await this.openFolder(path);
      else await this.deps.app.openPath(path);
    }
  }
}
