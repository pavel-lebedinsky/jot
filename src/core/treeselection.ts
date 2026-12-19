// Selecting rows of the file tree with the mouse, as in Finder: click
// selects one row, ⌘-click adds or removes a row, ⇧-click selects the
// range from the last clicked row. Paths keep the order they were selected
// in, which decides the sides of a comparison.

export class TreeSelection {
  private selected: string[] = [];
  private anchor: string | null = null;

  get paths(): readonly string[] {
    return this.selected;
  }

  has(path: string): boolean {
    return this.selected.includes(path);
  }

  /** A plain click. */
  select(path: string): void {
    this.selected = [path];
    this.anchor = path;
  }

  /** ⌘-click. */
  toggle(path: string): void {
    this.selected = this.has(path)
      ? this.selected.filter((selected) => selected !== path)
      : [...this.selected, path];
    this.anchor = path;
  }

  /** ⇧-click: the rows from the anchor to `path`, in `visible` (top-to-bottom) order. */
  extend(path: string, visible: readonly string[]): void {
    const from = this.anchor === null ? -1 : visible.indexOf(this.anchor);
    const to = visible.indexOf(path);
    if (from === -1 || to === -1) {
      this.select(path);
      return;
    }
    const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1);
    this.selected = from <= to ? range : range.reverse();
  }

  /** Forgets rows that are no longer shown (a folder collapsed or a file deleted). */
  retain(visible: ReadonlySet<string>): void {
    this.selected = this.selected.filter((path) => visible.has(path));
    if (this.anchor !== null && !visible.has(this.anchor)) this.anchor = null;
  }

  clear(): void {
    this.selected = [];
    this.anchor = null;
  }
}
