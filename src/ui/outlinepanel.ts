// The sidebar's outline: the symbols of the active file, the one holding the
// cursor marked.

import type { Location, OutlineState } from "../ports";

export class OutlinePanel {
  readonly element = document.createElement("div");
  /** What the rows were built from, to rebuild them only when it changes. */
  private built = "";
  private current: number | null = null;
  private places: Location[] = [];

  constructor(open: (location: Location) => void) {
    this.element.className = "outline";
    this.element.tabIndex = -1;
    this.element.addEventListener("click", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
      const place = this.places[Number(row?.dataset.index ?? Number.NaN)];
      if (place) open(place);
    });
    this.element.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      const rows = [...this.element.querySelectorAll<HTMLElement>("[data-index]")];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      const from = at === -1 ? (this.current ?? -step) : at;
      rows[Math.max(0, Math.min(from + step, rows.length - 1))]?.focus();
    });
  }

  focus(): void {
    this.element.focus();
  }

  render(state: OutlineState): void {
    const list = state.list;
    const symbols = list?.symbols ?? [];
    this.places = symbols.map(({ line, column, length }) => ({ line, column, length }));
    const built = JSON.stringify([state.message, symbols, list?.partial]);
    if (built !== this.built) {
      this.built = built;
      this.current = null;
      const rows: HTMLElement[] = symbols.map((symbol, index) => {
        const row = document.createElement("button");
        row.className = "outline-row";
        row.dataset.index = String(index);
        row.style.paddingLeft = `${12 + symbol.depth * 12}px`;
        row.title = `${symbol.kind}, line ${symbol.line}`;
        const name = document.createElement("span");
        name.className = "outline-name";
        name.textContent = symbol.name;
        const kind = document.createElement("span");
        kind.className = "outline-kind";
        kind.textContent = symbol.kind;
        row.append(name, kind);
        return row;
      });
      if (state.message !== null) rows.unshift(note(state.message));
      if (list?.partial) rows.push(note("Only the start of this file has been read."));
      this.element.replaceChildren(...rows);
    }
    const current = list?.current ?? null;
    if (current === this.current) return;
    this.current = current;
    this.element.querySelector(".outline-row.current")?.classList.remove("current");
    const row = this.element.querySelector(`[data-index="${current}"]`);
    row?.classList.add("current");
    row?.scrollIntoView({ block: "nearest" });
  }
}

function note(text: string): HTMLElement {
  const element = document.createElement("p");
  element.className = "outline-note";
  element.textContent = text;
  return element;
}
