// Go to Symbol: the functions, classes and headings of the active file.

import type { App } from "./app";
import type { Dialogs, EditorPort, Location } from "./ports";
import type { PickerPort } from "./workspace";

export interface OutlineDeps {
  app: Pick<App, "activeTab">;
  editor: Pick<EditorPort, "symbols" | "reveal">;
  picker: Pick<PickerPort, "pick">;
  dialogs: Pick<Dialogs, "showInfo">;
}

export class Outline {
  constructor(private readonly deps: OutlineDeps) {}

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
