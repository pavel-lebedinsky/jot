// Go to Symbol and the outline view: the functions, classes and headings of
// the active file.

import type { App } from "./app";
import type { Dialogs, EditorPort, Location, OutlineState } from "./ports";
import type { PickerPort } from "./workspace";

export interface OutlineDeps {
  app: Pick<App, "activeTab">;
  editor: Pick<EditorPort, "symbols" | "reveal">;
  picker: Pick<PickerPort, "pick">;
  dialogs: Pick<Dialogs, "showInfo">;
  /** The sidebar's outline view. */
  view: { readonly outlineShown: boolean; renderOutline(state: OutlineState): void };
  /** Brings the text into view, out of a preview, to jump in it. */
  showText(): void;
}

/** How long after the last change the outline catches up. */
export const OUTLINE_DELAY_MS = 200;

export class Outline {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: OutlineDeps) {}

  /** The text, the cursor or the tab changed. */
  schedule(): void {
    if (!this.deps.view.outlineShown || this.timer !== undefined) return;
    this.timer = setTimeout(() => this.refresh(), OUTLINE_DELAY_MS);
  }

  refresh(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.deps.view.outlineShown) return;
    const open = this.deps.app.activeTab !== null;
    const list = open ? this.deps.editor.symbols() : null;
    let message: string | null = null;
    if (!open) message = "No file is open.";
    else if (!list) message = "Symbols cannot be read in this kind of file.";
    else if (list.symbols.length === 0) message = "There are no symbols in this file.";
    this.deps.view.renderOutline({ list, message });
  }

  /** Jumps to a symbol picked in the outline. */
  open(location: Location): void {
    const tab = this.deps.app.activeTab;
    if (!tab) return;
    this.deps.showText();
    this.deps.editor.reveal(tab.id, location);
  }

  async goToSymbol(): Promise<void> {
    const tab = this.deps.app.activeTab;
    if (!tab) return;
    const list = this.deps.editor.symbols();
    if (!list || list.symbols.length === 0) {
      void this.deps.dialogs.showInfo(
        list
          ? "There are no symbols in this file."
          : "Symbols cannot be read in this kind of file.",
      );
      return;
    }
    const chosen = await this.deps.picker.pick<Location>({
      placeholder: list.partial ? "Go to symbol (only the start of this file)" : "Go to symbol",
      selected: list.current,
      items: list.symbols.map(({ name, kind, depth, line, column, length }) => {
        // Non-breaking, so the indentation shows.
        const label = "\u00a0\u00a0".repeat(depth) + name;
        return {
          label,
          detail: `${kind} · ${line}`,
          filterText: name,
          value: { line, column, length },
        };
      }),
    });
    if (chosen && this.deps.app.activeTab?.id === tab.id) this.deps.editor.reveal(tab.id, chosen);
  }
}
