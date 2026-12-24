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
}

export type TabPatch = Partial<Omit<Tab, "id">>;

export interface NewTab {
  id?: string;
  path: string | null;
  dirty: boolean;
  diskModified?: number | null;
  version?: FileVersion | null;
  markdownMode?: MarkdownMode | null;
  format?: TextFormat;
}

/** Ordered list of tabs plus which one is active. Pure state, no I/O. */
export class TabList {
  private readonly tabs: Tab[] = [];
  private activeTabId: string | null = null;

  constructor(private readonly newId: () => string = () => crypto.randomUUID()) {}

  get all(): readonly Readonly<Tab>[] {
    return this.tabs;
  }

  get activeId(): string | null {
    return this.activeTabId;
  }

  get active(): Readonly<Tab> | undefined {
    return this.activeTabId === null ? undefined : this.get(this.activeTabId);
  }

  get(id: string): Readonly<Tab> | undefined {
    return this.tabs.find((tab) => tab.id === id);
  }

  findByPath(path: string): Readonly<Tab> | undefined {
    return this.tabs.find((tab) => tab.path === path);
  }

  /** Appends a tab. The first tab added becomes active. */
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
    };
    this.tabs.push(tab);
    this.activeTabId ??= id;
    return tab;
  }

  /**
   * Removes a tab and returns the id that is active afterwards. Closing the
   * active tab activates its right neighbour, or the left one at the end.
   */
  remove(id: string): string | null {
    const index = this.indexOf(id);
    this.tabs.splice(index, 1);
    if (this.activeTabId === id) {
      const neighbour = this.tabs[Math.min(index, this.tabs.length - 1)];
      this.activeTabId = neighbour?.id ?? null;
    }
    return this.activeTabId;
  }

  activate(id: string): void {
    this.activeTabId = this.require(id).id;
  }

  update(id: string, patch: TabPatch): void {
    Object.assign(this.require(id), patch);
  }

  /** The id `offset` places from the active tab, wrapping around. */
  neighbourOfActive(offset: number): string | null {
    if (this.activeTabId === null) return null;
    const count = this.tabs.length;
    const index = this.indexOf(this.activeTabId);
    return this.tabs[(((index + offset) % count) + count) % count]?.id ?? null;
  }

  private require(id: string): Tab {
    const tab = this.tabs.find((candidate) => candidate.id === id);
    if (!tab) throw new Error(`unknown tab id ${id}`);
    return tab;
  }

  private indexOf(id: string): number {
    const index = this.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) throw new Error(`unknown tab id ${id}`);
    return index;
  }
}
