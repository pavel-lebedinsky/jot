import type { DiskTracked } from "./disk";
import { PLAIN, type TextFormat } from "./encodings";
import type { MarkdownMode } from "./markdown";
import type { FileVersion } from "./types";

/** Metadata of one open tab. Text lives in the editor, not here. */
export interface Tab extends DiskTracked {
  readonly id: string;
  path: string | null;
  dirty: boolean;
  /** An old version of a file: read-only, with no `path` of its own. */
  readonly version: FileVersion | null;
  markdownMode: MarkdownMode;
  /** What the file is read and written as. */
  format: TextFormat;
  /** Which side of a split view the tab is in; 0 when not split. */
  readonly pane: Pane;
  /** Set for a second view of another tab's document. */
  linkedTo: string | null;
}

export type Pane = 0 | 1;

export type TabPatch = Partial<Omit<Tab, "id" | "pane" | "linkedTo">>;

export interface NewTab {
  id?: string;
  path: string | null;
  dirty: boolean;
  diskModified?: number | null;
  version?: FileVersion | null;
  markdownMode?: MarkdownMode | null;
  format?: TextFormat;
  /** The focused pane if not given. */
  pane?: Pane;
}

/**
 * The open tabs, in order, each in one of two panes. Each pane has an active
 * tab and one pane has the focus; with everything in the first it is a plain
 * list. The second pane is never the only one with tabs. Pure state, no I/O.
 */
export class TabList {
  private tabs: Tab[] = [];
  private actives: [string | null, string | null] = [null, null];
  private focus: Pane = 0;

  constructor(private readonly newId: () => string = () => crypto.randomUUID()) {}

  get all(): readonly Readonly<Tab>[] {
    return this.tabs;
  }

  /** The tabs of one pane, in order. */
  in(pane: Pane): readonly Readonly<Tab>[] {
    return this.tabs.filter((tab) => tab.pane === pane);
  }

  get split(): boolean {
    return this.tabs.some((tab) => tab.pane === 1);
  }

  get focusedPane(): Pane {
    return this.focus;
  }

  /** The active tab of the focused pane. */
  get activeId(): string | null {
    return this.actives[this.focus];
  }

  get active(): Readonly<Tab> | undefined {
    const id = this.activeId;
    return id === null ? undefined : this.get(id);
  }

  activeIn(pane: Pane): string | null {
    return this.actives[pane];
  }

  get(id: string): Readonly<Tab> | undefined {
    return this.tabs.find((tab) => tab.id === id);
  }

  /** The tab showing `path`, in the focused pane if it has one there. */
  findByPath(path: string): Readonly<Tab> | undefined {
    const found = this.tabs.filter((tab) => tab.path === path);
    return found.find((tab) => tab.pane === this.focus) ?? found[0];
  }

  /** The other view of the document `id` shows, if there is one. */
  twinOf(id: string): Readonly<Tab> | undefined {
    const of = this.get(id)?.linkedTo;
    return this.tabs.find((tab) => tab.linkedTo === id || tab.id === of);
  }

  /** Makes `id` a second view of `of`: one file, one set of changes. */
  link(id: string, of: string): void {
    const { path, dirty, diskModified, deleted, format } = this.require(of);
    Object.assign(this.require(id), { path, dirty, diskModified, deleted, format, linkedTo: of });
  }

  /** Appends a tab. The first tab of a pane becomes its active one. */
  add(spec: NewTab): Readonly<Tab> {
    const id = spec.id ?? this.newId();
    if (this.get(id)) throw new Error(`duplicate tab id ${id}`);
    const tab: Tab = {
      id,
      path: spec.path,
      dirty: spec.dirty,
      diskModified: spec.diskModified ?? null,
      deleted: false,
      version: spec.version ?? null,
      markdownMode: spec.markdownMode ?? "source",
      format: spec.format ?? PLAIN,
      pane: spec.pane ?? this.focus,
      linkedTo: null,
    };
    this.tabs.push(tab);
    this.actives[tab.pane] ??= id;
    return tab;
  }

  /**
   * Removes a tab and returns the id that is active afterwards. Closing a
   * pane's active tab activates its right neighbour there, or the left one at
   * the end; closing its last tab closes the pane.
   */
  remove(id: string): string | null {
    const twin = this.twinOf(id);
    if (twin) Object.assign(this.require(twin.id), { linkedTo: null });
    this.take(id);
    this.settle();
    return this.activeId;
  }

  /** Activates a tab and gives its pane the focus. */
  activate(id: string): void {
    const tab = this.require(id);
    this.focus = tab.pane;
    this.actives[tab.pane] = tab.id;
  }

  /** Puts a tab in `pane` before the tab `before`, or last, and follows it. */
  place(id: string, pane: Pane, before: string | null): void {
    const tab = this.require(id);
    if (before === id) return;
    if (tab.pane === pane) this.tabs = this.tabs.filter((other) => other.id !== id);
    else this.take(id);
    const at = this.tabs.findIndex((other) => other.id === before && other.pane === pane);
    this.tabs.splice(at === -1 ? this.tabs.length : at, 0, { ...tab, pane });
    this.activate(id);
    this.settle();
  }

  /** Moves a tab to the end of `pane`, and follows it there. */
  moveToPane(id: string, pane: Pane): void {
    const tab = this.require(id);
    if (tab.pane !== pane) this.place(id, pane, null);
  }

  update(id: string, patch: TabPatch): void {
    Object.assign(this.require(id), patch);
    const twin = this.twinOf(id);
    if (!twin) return;
    // How a view shows the text is its own; the rest is the document's.
    const shared: TabPatch = { ...patch };
    delete shared.markdownMode;
    Object.assign(this.require(twin.id), shared);
  }

  /** The id `offset` places from the active tab in its pane, wrapping around. */
  neighbourOfActive(offset: number): string | null {
    const id = this.activeId;
    if (id === null) return null;
    const pane = this.in(this.focus);
    const count = pane.length;
    const index = pane.findIndex((tab) => tab.id === id);
    return pane[(((index + offset) % count) + count) % count]?.id ?? null;
  }

  private take(id: string): void {
    const { pane } = this.require(id);
    const before = this.in(pane).findIndex((tab) => tab.id === id);
    this.tabs = this.tabs.filter((tab) => tab.id !== id);
    if (this.actives[pane] !== id) return;
    const left = this.in(pane);
    this.actives[pane] = left[Math.min(before, left.length - 1)]?.id ?? null;
  }

  /**
   * With one pane empty, what is left is the whole view. `add` leaves this to
   * the caller, so that a new second pane can be filled.
   */
  settle(): void {
    if (this.in(0).length === 0 && this.split) {
      this.tabs = this.tabs.map((tab) => ({ ...tab, pane: 0 }));
      this.actives = [this.actives[1], null];
    }
    if (this.in(this.focus).length === 0) this.focus = 0;
  }

  private require(id: string): Tab {
    const tab = this.tabs.find((candidate) => candidate.id === id);
    if (!tab) throw new Error(`unknown tab id ${id}`);
    return tab;
  }
}
