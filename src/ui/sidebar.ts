// The sidebar: a file tree of the open folder, and Find in Files. It exists
// only in windows with a folder; a window without one is a plain editor. An
// activity bar on the window's edge switches between the views and stays
// visible when the sidebar is collapsed; the sidebar's right edge can be dragged to
// resize it (double-click resets it, dragging it very narrow collapses it).

import { SIDEBAR, collapsesAt } from "../core/layout";
import { basename, errorMessage, dirname } from "../core/text";
import type { DirEntry, SearchQuery, SearchResults, SidebarView } from "../core/types";
import type { OutlineState } from "../ports";
import { OutlinePanel } from "./outlinepanel";
import type { Location } from "../ports";
import type { SidebarPort } from "../workspace";
import { type GitStates, STATE_LABELS } from "../core/gitstatus";
import { TreeSelection } from "../core/treeselection";
import type { TreeItem } from "../menus";
import { chevronElement, fileIconElement, folderIconElement } from "./icons";
import { FolderSearchPanel } from "./foldersearch";
import type { ReplaceRequest } from "../replace";

export interface SidebarHandlers {
  listDir(path: string): Promise<DirEntry[]>;
  search(query: SearchQuery): Promise<SearchResults>;
  /** Replace All was pressed; what was done, or `null`. */
  replaceAll(request: ReplaceRequest): Promise<string | null>;
  openFile(path: string, location?: Location): void;
  /** Right-click on the file tree, with the selected rows in selection order. */
  showContextMenu(selection: TreeItem[]): void;
  newFile(dir: string): void;
  newFolder(dir: string): void;
  /** A symbol in the outline was picked. */
  openSymbol(location: Location): void;
  /** The outline came into view, and needs its symbols. */
  outlineOpened(): void;
  /** An activity bar button was clicked. */
  activateView(view: SidebarView): void;
  collapse(): void;
  /** A drag of the sidebar's edge ended at `width`. */
  resize(width: number, windowWidth: number): void;
  resetWidth(): void;
}

export interface SidebarElements {
  activityBar: HTMLElement;
  panel: HTMLElement;
  sash: HTMLElement;
}

/** The commit panel the sidebar shows as its third view. */
export interface CommitPanelPort {
  element: HTMLElement;
  focus(): void;
}

const VIEWS: Record<SidebarView, { title: string; label: string; command: string; icon: string }> =
  {
    files: {
      title: "Files",
      label: "Files",
      command: "show_files",
      icon: '<path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/>',
    },
    search: {
      title: "Search",
      label: "Search",
      command: "find_in_files",
      icon: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
    },
    commit: {
      title: "Commit",
      label: "Commit",
      command: "show_commit",
      icon: '<circle cx="12" cy="12" r="4"/><path d="M3 12h5M16 12h5"/>',
    },
    outline: {
      title: "Outline",
      label: "Outline",
      command: "show_outline",
      icon: '<path d="M4 6h16M9 12h11M9 18h11"/>',
    },
  };

export class Sidebar implements SidebarPort {
  private readonly tree: FileTree;
  private readonly searchPanel: FolderSearchPanel;
  /** New File and New Folder, shown with the files. */
  private readonly creators: HTMLButtonElement[];
  private readonly outlinePanel: OutlinePanel;
  private readonly onOutlineOpened: () => void;
  private outlineWasShown = false;
  private readonly buttons: Record<SidebarView, HTMLButtonElement>;
  private readonly title = element("span", "sidebar-title");
  private readonly badge = element("span", "activity-badge");
  /** The view asked for; the commit view is only shown inside a repository. */
  private view: SidebarView = "files";
  private visible = false;
  private hasFolder = false;
  private commitAvailable = false;

  constructor(
    private readonly elements: SidebarElements,
    handlers: SidebarHandlers,
    private readonly commitPanel: CommitPanelPort,
  ) {
    const { activityBar, panel, sash } = elements;
    activityBar.setAttribute("role", "toolbar");
    activityBar.setAttribute("aria-orientation", "vertical");
    this.buttons = {
      files: activityButton("files", () => handlers.activateView("files")),
      search: activityButton("search", () => handlers.activateView("search")),
      commit: activityButton("commit", () => handlers.activateView("commit")),
      outline: activityButton("outline", () => handlers.activateView("outline")),
    };
    this.badge.hidden = true;
    this.buttons.commit.append(this.badge);
    this.buttons.commit.hidden = true;
    activityBar.append(
      this.buttons.files,
      this.buttons.search,
      this.buttons.commit,
      this.buttons.outline,
    );

    const header = element("div", "sidebar-header");
    const collapse = element("button", "sidebar-collapse");
    collapse.title = "Collapse Sidebar";
    collapse.dataset.shortcut = "toggle_sidebar";
    collapse.setAttribute("aria-label", "Collapse sidebar");
    collapse.innerHTML = svg('<path d="M14 6l-6 6 6 6"/>');
    collapse.addEventListener("click", () => handlers.collapse());
    this.tree = new FileTree(handlers);
    const creator = (label: string, icon: string, create: (dir: string) => void) => {
      const button = element("button", "sidebar-create");
      button.title = label;
      button.setAttribute("aria-label", label);
      // Static markup, never user data.
      button.innerHTML = svg(icon);
      button.addEventListener("click", () => {
        const dir = this.tree.targetDir();
        if (dir !== null) create(dir);
      });
      return button;
    };
    this.creators = [
      creator("New File", '<path d="M6 3h7l5 5v3M6 3v18h6M13 3v5h5M17 14v7M13.5 17.5h7"/>', (dir) =>
        handlers.newFile(dir),
      ),
      creator("New Folder", '<path d="M12 19H3V5h6l2 2h10v4M17 14v7M13.5 17.5h7"/>', (dir) =>
        handlers.newFolder(dir),
      ),
    ];
    const actions = element("div", "sidebar-actions");
    actions.append(...this.creators, collapse);
    header.append(this.title, actions);

    this.searchPanel = new FolderSearchPanel(handlers);
    this.outlinePanel = new OutlinePanel((location) => handlers.openSymbol(location));
    this.onOutlineOpened = () => handlers.outlineOpened();
    panel.append(
      header,
      this.tree.element,
      this.searchPanel.element,
      commitPanel.element,
      this.outlinePanel.element,
    );

    attachSash(sash, panel, handlers, (collapsed) => {
      panel.classList.toggle("collapsing", collapsed);
    });
    this.showView("files", false);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.renderLayout();
  }

  setWidth(width: number | null): void {
    this.elements.panel.style.width = `${width ?? SIDEBAR.defaultWidth}px`;
  }

  setFolder(folder: string | null): void {
    this.hasFolder = folder !== null;
    this.tree.setRoot(folder);
    this.renderLayout();
  }

  expand(dir: string): void {
    void this.tree.expand(dir);
  }

  showReplace(): void {
    this.searchPanel.showReplace();
  }

  showView(view: SidebarView, focus: boolean): void {
    this.view = view;
    this.renderView();
    if (!focus) return;
    if (this.shownView === "search") this.searchPanel.focus();
    else if (this.shownView === "commit") this.commitPanel.focus();
    else if (this.shownView === "outline") this.outlinePanel.focus();
  }

  get outlineShown(): boolean {
    return this.hasFolder && this.visible && this.shownView === "outline";
  }

  renderOutline(state: OutlineState): void {
    this.outlinePanel.render(state);
  }

  /** Whether the folder is a repository, and how many files are changed. */
  setCommitAvailable(available: boolean, changed: number): void {
    this.commitAvailable = available;
    this.buttons.commit.hidden = !available;
    this.badge.hidden = !available || changed === 0;
    this.badge.textContent = changed > 99 ? "99+" : String(changed);
    this.renderView();
  }

  /** What is on screen: outside a repository the commit view gives way to the files. */
  private get shownView(): SidebarView {
    return this.view === "commit" && !this.commitAvailable ? "files" : this.view;
  }

  private renderView(): void {
    const view = this.shownView;
    this.title.textContent = VIEWS[view].title;
    this.tree.element.hidden = view !== "files";
    for (const button of this.creators) button.hidden = view !== "files";
    this.searchPanel.element.hidden = view !== "search";
    this.commitPanel.element.hidden = view !== "commit";
    this.outlinePanel.element.hidden = view !== "outline";
    this.renderButtons();
  }

  setActivePath(path: string | null): void {
    this.tree.setActivePath(path);
  }

  /** Colors the file tree by Git state; `null` removes the colors. */
  setGitStates(states: GitStates | null): void {
    this.tree.setGitStates(states);
  }

  refresh(): void {
    if (this.shownView === "files") void this.tree.refresh();
  }

  /** Without a folder, the activity bar, panel and drag handle all go away. */
  private renderLayout(): void {
    const { activityBar, panel, sash } = this.elements;
    activityBar.hidden = !this.hasFolder;
    panel.hidden = !(this.hasFolder && this.visible);
    sash.hidden = panel.hidden;
    this.renderButtons();
  }

  private renderButtons(): void {
    for (const [name, button] of Object.entries(this.buttons)) {
      const active = this.visible && name === this.shownView;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    // Every change of what is on screen ends up here.
    const outline = this.outlineShown;
    if (outline && !this.outlineWasShown) this.onOutlineOpened();
    this.outlineWasShown = outline;
  }
}

/**
 * Dragging the sidebar's edge. The panel follows the pointer; past the
 * collapse threshold it is shown collapsing, and the final width goes to
 * the controller on release.
 */
function attachSash(
  sash: HTMLElement,
  panel: HTMLElement,
  handlers: SidebarHandlers,
  showCollapsing: (collapsing: boolean) => void,
): void {
  sash.setAttribute("role", "separator");
  sash.setAttribute("aria-orientation", "vertical");
  sash.title = "Drag to resize, double-click to reset";
  sash.addEventListener("dblclick", () => handlers.resetWidth());
  sash.addEventListener("pointerdown", (start) => {
    if (start.button !== 0) return;
    start.preventDefault();
    sash.setPointerCapture(start.pointerId);
    const startX = start.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    let width = startWidth;
    document.body.classList.add("resizing");

    const move = (event: PointerEvent) => {
      width = startWidth + event.clientX - startX;
      const collapsing = collapsesAt(width);
      showCollapsing(collapsing);
      if (!collapsing) panel.style.width = `${Math.max(SIDEBAR.minWidth, width)}px`;
    };
    const end = () => {
      sash.removeEventListener("pointermove", move);
      sash.removeEventListener("pointerup", end);
      sash.removeEventListener("pointercancel", end);
      document.body.classList.remove("resizing");
      showCollapsing(false);
      if (width !== startWidth) handlers.resize(width, window.innerWidth);
    };
    sash.addEventListener("pointermove", move);
    sash.addEventListener("pointerup", end);
    sash.addEventListener("pointercancel", end);
  });
}

function svg(paths: string): string {
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function activityButton(view: SidebarView, onClick: () => void): HTMLButtonElement {
  const created = element("button", "activity-button");
  created.title = VIEWS[view].label;
  created.setAttribute("aria-label", VIEWS[view].label);
  // Static markup from VIEWS, never user data.
  created.innerHTML = svg(VIEWS[view].icon);
  created.addEventListener("click", onClick);
  created.dataset.shortcut = VIEWS[view].command;
  return created;
}

/**
 * A lazily loaded tree: folders are listed when first expanded. Rows can be
 * selected as in Finder (click, ⌘-click, ⇧-click); right-click shows the
 * menu for the selection.
 */
class FileTree {
  readonly element = element("div", "file-tree");
  private root: string | null = null;
  private readonly expanded = new Set<string>();
  private readonly selection = new TreeSelection();
  /** Whether each shown row is a folder, in top-to-bottom order. */
  private rows = new Map<string, boolean>();
  private activePath: string | null = null;
  private git: GitStates | null = null;

  constructor(private readonly handlers: SidebarHandlers) {
    this.element.tabIndex = -1;
    this.element.addEventListener("click", (event) => {
      const path = rowPath(event);
      if (path === null) {
        // A click on empty space lets go, so that New means the folder itself.
        this.selection.clear();
        this.renderSelection();
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        this.selection.toggle(path);
      } else if (event.shiftKey) {
        this.selection.extend(path, [...this.rows.keys()]);
      } else {
        this.selection.select(path);
        if (this.rows.get(path) === true) void this.toggle(path);
        else handlers.openFile(path);
      }
      this.renderSelection();
    });
    this.element.addEventListener("contextmenu", (event) => {
      const path = rowPath(event);
      if (path === null) {
        // Empty space belongs to the folder itself.
        if (this.root === null) return;
        event.preventDefault();
        handlers.showContextMenu([{ path: this.root, isDir: true }]);
        return;
      }
      event.preventDefault();
      if (!this.selection.has(path)) {
        this.selection.select(path);
        this.renderSelection();
      }
      handlers.showContextMenu(
        this.selection.paths.map((selected) => ({
          path: selected,
          isDir: this.rows.get(selected) === true,
        })),
      );
    });
  }

  /** Where something new goes: the selected folder, or beside the selected file. */
  targetDir(): string | null {
    const [path, ...more] = this.selection.paths;
    if (path === undefined || more.length > 0) return this.root;
    return this.rows.get(path) === true ? path : dirname(path);
  }

  async expand(dir: string): Promise<void> {
    this.expanded.add(dir);
    await this.refresh();
  }

  setRoot(root: string | null): void {
    if (root === this.root) return;
    this.root = root;
    this.expanded.clear();
    this.selection.clear();
    if (root !== null) this.expanded.add(root);
    void this.refresh();
  }

  setGitStates(states: GitStates | null): void {
    this.git = states;
    this.element
      .querySelectorAll<HTMLElement>(".tree-row")
      .forEach((row) => this.showGitState(row));
  }

  /** Marks a row with its Git state (a color) and says so in its tooltip. */
  private showGitState(row: HTMLElement): void {
    const path = row.dataset.path ?? "";
    const state = this.git?.get(path) ?? null;
    if (state === null) delete row.dataset.git;
    else row.dataset.git = state;
    row.title = state === null ? path : `${path}\n${STATE_LABELS[state]}`;
  }

  setActivePath(path: string | null): void {
    this.activePath = path;
    this.element.querySelectorAll<HTMLElement>(".tree-row").forEach((row) => {
      row.classList.toggle("active", row.dataset.path === path);
    });
  }

  /** Re-lists every expanded folder, picking up files added or removed. */
  async refresh(): Promise<void> {
    const root = this.root;
    if (root === null) {
      this.element.replaceChildren();
      this.rows = new Map();
      return;
    }
    const title = element("div", "tree-root");
    title.textContent = basename(root);
    title.title = root;
    const rows = new Map<string, boolean>();
    const list = await this.renderDir(root, 0, rows);
    if (root !== this.root) return;
    this.rows = rows;
    this.selection.retain(new Set(rows.keys()));
    this.element.replaceChildren(title, list);
    this.renderSelection();
  }

  private renderSelection(): void {
    this.element.querySelectorAll<HTMLElement>(".tree-row").forEach((row) => {
      const path = row.dataset.path ?? "";
      row.classList.toggle("selected", this.selection.has(path));
      row.setAttribute("aria-selected", String(this.selection.has(path)));
    });
  }

  private async toggle(path: string): Promise<void> {
    if (this.expanded.has(path)) this.expanded.delete(path);
    else this.expanded.add(path);
    await this.refresh();
  }

  private async renderDir(
    path: string,
    depth: number,
    rows: Map<string, boolean>,
  ): Promise<HTMLElement> {
    const list = element("ul", "tree-list");
    let entries: DirEntry[];
    try {
      entries = await this.handlers.listDir(path);
    } catch (error) {
      const failed = element("li", "tree-error");
      failed.textContent = errorMessage(error);
      list.append(failed);
      return list;
    }
    for (const entry of entries) {
      rows.set(entry.path, entry.isDir);
      const item = element("li");
      const row = element("div", "tree-row");
      row.dataset.path = entry.path;
      row.dataset.dir = String(entry.isDir);
      row.style.paddingLeft = `${4 + depth * 16}px`;
      this.showGitState(row);
      row.classList.toggle("active", entry.path === this.activePath);
      const open = entry.isDir && this.expanded.has(entry.path);
      const name = element("span", "tree-name");
      name.textContent = entry.name;
      row.append(
        chevronElement(entry.isDir ? (open ? "open" : "closed") : "none"),
        entry.isDir ? folderIconElement(open) : fileIconElement(entry.name),
        name,
      );
      item.append(row);
      if (open) item.append(await this.renderDir(entry.path, depth + 1, rows));
      list.append(item);
    }
    return list;
  }
}

function rowPath(event: MouseEvent): string | null {
  const row = (event.target as HTMLElement).closest<HTMLElement>(".tree-row");
  return row?.dataset.path ?? null;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className !== undefined) created.className = className;
  return created;
}
