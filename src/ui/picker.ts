// A keyboard-driven fuzzy picker, shared by Go to File and the command
// palette. Type to filter, arrows to move, Enter to pick, Escape to cancel.

import { rankItems } from "../core/fuzzy";
import type { PickerPort, PickItem } from "../workspace";

const MAX_SHOWN = 100;

export class Picker implements PickerPort {
  private readonly backdrop: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private cancel: (() => void) | null = null;

  constructor(
    host: HTMLElement,
    private readonly onClosed: () => void,
  ) {
    this.backdrop = document.createElement("div");
    this.backdrop.className = "picker-backdrop";
    this.backdrop.hidden = true;
    const panel = document.createElement("div");
    panel.className = "picker";
    panel.setAttribute("role", "dialog");
    this.input = document.createElement("input");
    this.input.className = "picker-input";
    this.input.spellcheck = false;
    this.input.setAttribute("aria-autocomplete", "list");
    this.list = document.createElement("ul");
    this.list.className = "picker-list";
    this.list.setAttribute("role", "listbox");
    panel.append(this.input, this.list);
    this.backdrop.append(panel);
    host.append(this.backdrop);

    this.backdrop.addEventListener("mousedown", (event) => {
      if (event.target === this.backdrop) this.cancel?.();
    });
  }

  ask(options: {
    placeholder: string;
    initial?: string;
    secret?: boolean;
    /** Enter on an empty box answers "" instead of cancelling. */
    allowEmpty?: boolean;
  }): Promise<string | null> {
    this.cancel?.();
    return new Promise<string | null>((resolve) => {
      const input = this.input;
      const finish = (value: string | null) => {
        this.backdrop.hidden = true;
        this.list.hidden = false;
        input.removeEventListener("keydown", onKey);
        this.cancel = null;
        // A password is not left behind in the box.
        this.input.type = "text";
        this.input.value = "";
        resolve(value);
        this.onClosed();
      };
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          const value = input.value.trim();
          finish(value === "" && !options.allowEmpty ? null : value);
        } else if (event.key === "Escape") finish(null);
        else return;
        event.preventDefault();
      };
      this.cancel = () => finish(null);
      this.list.replaceChildren();
      this.list.hidden = true;
      input.placeholder = options.placeholder;
      input.type = options.secret ? "password" : "text";
      input.value = options.initial ?? "";
      input.addEventListener("keydown", onKey);
      this.backdrop.hidden = false;
      input.focus();
      input.select();
    });
  }

  pick<T>(options: {
    placeholder: string;
    items: PickItem<T>[];
    selected?: number;
  }): Promise<T | null> {
    this.cancel?.();
    return new Promise<T | null>((resolve) => {
      const input = this.input;
      const list = this.list;
      let shown: PickItem<T>[] = [];
      let selected = 0;

      const finish = (value: T | null) => {
        this.backdrop.hidden = true;
        this.input.removeEventListener("input", render);
        this.input.removeEventListener("keydown", onKey);
        this.list.removeEventListener("mousedown", onClick);
        this.cancel = null;
        resolve(value);
        this.onClosed();
      };

      const highlight = () => {
        this.list.querySelectorAll(".picker-item").forEach((element, index) => {
          element.classList.toggle("selected", index === selected);
          element.setAttribute("aria-selected", String(index === selected));
          if (index === selected) element.scrollIntoView({ block: "nearest" });
        });
      };

      const render = (): void => {
        const ranked = rankItems(
          input.value,
          options.items,
          (item) => item.filterText ?? item.label,
          // Starting in the middle of a list needs all of it.
          options.selected === undefined ? MAX_SHOWN : options.items.length,
        );
        shown = ranked.map((entry) => entry.item);
        selected = input.value === "" ? (options.selected ?? 0) : 0;
        list.replaceChildren(
          ...ranked.map(({ item, match }, index) => renderItem(item, match.positions, index)),
        );
        if (ranked.length === 0) {
          const empty = document.createElement("li");
          empty.className = "picker-empty";
          empty.textContent = "No matches";
          list.append(empty);
        }
        highlight();
      };

      const onKey = (event: KeyboardEvent) => {
        if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
          selected = Math.min(selected + 1, shown.length - 1);
          highlight();
        } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
          selected = Math.max(selected - 1, 0);
          highlight();
        } else if (event.key === "Enter") {
          finish(shown[selected]?.value ?? null);
        } else if (event.key === "Escape") {
          finish(null);
        } else {
          return;
        }
        event.preventDefault();
      };

      const onClick = (event: MouseEvent) => {
        const element = (event.target as HTMLElement).closest<HTMLElement>(".picker-item");
        const index = Number(element?.dataset.index);
        if (element && Number.isInteger(index)) {
          event.preventDefault();
          finish(shown[index]?.value ?? null);
        }
      };

      this.cancel = () => finish(null);
      input.placeholder = options.placeholder;
      input.value = "";
      input.addEventListener("input", render);
      input.addEventListener("keydown", onKey);
      list.addEventListener("mousedown", onClick);
      this.backdrop.hidden = false;
      render();
      input.focus();

      function renderItem(item: PickItem<T>, positions: number[], index: number): HTMLElement {
        const element = document.createElement("li");
        element.className = "picker-item";
        element.dataset.index = String(index);
        element.setAttribute("role", "option");
        const label = document.createElement("span");
        label.className = "picker-label";
        // Matches are found in filterText; highlight the part that is the label.
        const filterText = item.filterText ?? item.label;
        const offset = filterText.endsWith(item.label) ? filterText.length - item.label.length : -1;
        appendHighlighted(
          label,
          item.label,
          offset < 0 ? [] : positions.map((p) => p - offset).filter((p) => p >= 0),
        );
        element.append(label);
        if (item.detail) {
          const detail = document.createElement("span");
          detail.className = "picker-detail";
          detail.textContent = item.detail;
          element.append(detail);
        }
        return element;
      }
    });
  }
}

/** Appends `text` to `parent`, wrapping the characters at `positions` in <mark>. */
export function appendHighlighted(parent: HTMLElement, text: string, positions: number[]): void {
  const marked = new Set(positions);
  let run = "";
  let runMarked = false;
  const flush = () => {
    if (run === "") return;
    if (runMarked) {
      const mark = document.createElement("mark");
      mark.textContent = run;
      parent.append(mark);
    } else {
      parent.append(run);
    }
    run = "";
  };
  for (let i = 0; i < text.length; i++) {
    const isMarked = marked.has(i);
    if (isMarked !== runMarked) {
      flush();
      runMarked = isMarked;
    }
    run += text.charAt(i);
  }
  flush();
}
