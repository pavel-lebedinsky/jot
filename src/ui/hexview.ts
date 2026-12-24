// The hex editor for files that are not text: offsets, bytes and characters,
// edited as old terminal tools did it, typing over bytes or between them. The
// bytes are the document of an editor state, which keeps undo and selection;
// only the rows on screen are built.

import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

import {
  fromBytes,
  hexByte,
  parseHex,
  parseOffset,
  printable,
  ROW,
  searchBytes,
  toBytes,
  utf8,
} from "../core/hex";
import { GLYPHS, icon } from "./icon";

export interface HexTarget {
  readonly state: EditorState;
  dispatch(spec: TransactionSpec): void;
}

/** As in the stylesheet. */
const ROW_HEIGHT = 20;
/** Rows built above and below what is seen. */
const SPARE = 8;

type Pane = "hex" | "text";

export class HexView {
  readonly dom = document.createElement("div");
  private readonly scroller = document.createElement("div");
  private readonly spacer = document.createElement("div");
  private readonly overwriteButton = document.createElement("button");
  private readonly find = document.createElement("input");
  private readonly goto = document.createElement("input");
  private readonly message = document.createElement("span");
  private target: HexTarget | null = null;
  private pane: Pane = "hex";
  /** The next hex digit is the low half of the byte at the cursor. */
  private low = false;
  private inserting = false;

  constructor(
    root: HTMLElement,
    /** The mode changed, which the status bar shows. */
    private readonly onModeChanged: () => void,
  ) {
    this.dom.className = "hex-view";
    this.dom.hidden = true;

    const bar = document.createElement("div");
    bar.className = "hex-toolbar";
    this.overwriteButton.type = "button";
    this.overwriteButton.className = "hex-mode";
    this.overwriteButton.title = "Typing inserts bytes instead of replacing them (Insert)";
    this.overwriteButton.textContent = "Insert mode";
    this.overwriteButton.setAttribute("aria-pressed", "false");
    this.overwriteButton.addEventListener("click", () => this.toggleInsert());
    const box = (input: HTMLInputElement, label: string) => {
      input.placeholder = label;
      input.setAttribute("aria-label", label);
      input.spellcheck = false;
      const wrap = document.createElement("div");
      wrap.className = "find-box";
      wrap.append(input);
      return wrap;
    };
    const next = document.createElement("button");
    next.type = "button";
    next.title = "Find next (Enter)";
    next.setAttribute("aria-label", "Find next");
    next.append(icon(GLYPHS.downward));
    next.addEventListener("click", () => this.findNext());
    this.message.className = "find-count";
    this.message.setAttribute("aria-live", "polite");
    bar.append(
      box(this.find, 'Find hex or "text"'),
      next,
      box(this.goto, "Go to offset (31 or 0x1F)"),
      this.message,
      this.overwriteButton,
    );
    this.find.addEventListener("keydown", (event) => this.boxKey(event, () => this.findNext()));
    this.goto.addEventListener("keydown", (event) => this.boxKey(event, () => this.goToTyped()));

    this.scroller.className = "hex-scroll";
    this.scroller.tabIndex = 0;
    this.scroller.setAttribute("role", "application");
    this.scroller.setAttribute("aria-label", "Bytes of the file");
    this.spacer.className = "hex-rows";
    this.scroller.append(this.spacer);
    this.dom.append(bar, this.scroller);
    root.append(this.dom);

    this.scroller.addEventListener("scroll", () => this.draw(), { passive: true });
    this.scroller.addEventListener("keydown", (event) => this.key(event));
    this.scroller.addEventListener("mousedown", (event) => this.press(event));
    this.scroller.addEventListener("copy", (event) => this.copy(event));
    this.scroller.addEventListener("cut", (event) => {
      this.copy(event);
      this.remove(...this.selected());
    });
    this.scroller.addEventListener("paste", (event) => this.paste(event));
  }

  get insertMode(): boolean {
    return this.inserting;
  }

  /** Shows `target`'s bytes with the row holding `top` first. */
  show(target: HexTarget, top: number): void {
    this.target = target;
    this.low = false;
    this.message.textContent = "";
    this.dom.hidden = false;
    this.draw();
    this.scroller.scrollTop = Math.floor(top / ROW) * ROW_HEIGHT;
    this.draw();
    this.focus();
  }

  hide(): void {
    this.target = null;
    this.dom.hidden = true;
    this.spacer.replaceChildren();
  }

  /** The offset at the top of the screen. */
  get topOffset(): number {
    return Math.floor(this.scroller.scrollTop / ROW_HEIGHT) * ROW;
  }

  focus(): void {
    this.scroller.focus();
  }

  focusFind(): void {
    this.find.focus();
    this.find.select();
  }

  focusGoTo(): void {
    this.goto.focus();
    this.goto.select();
  }

  selectAll(): void {
    const length = this.target?.state.doc.length ?? 0;
    this.select(0, Math.max(0, length - 1));
  }

  /** Draws the rows on screen; call after the bytes or the cursor change. */
  draw(): void {
    const target = this.target;
    if (!target) return;
    const { doc, selection } = target.state;
    // One place past the end, to append.
    const rows = Math.floor(doc.length / ROW) + 1;
    this.spacer.style.height = `${rows * ROW_HEIGHT}px`;
    const first = Math.max(0, Math.floor(this.scroller.scrollTop / ROW_HEIGHT) - SPARE);
    const visible = Math.ceil((this.scroller.clientHeight || 600) / ROW_HEIGHT) + 2 * SPARE;
    const [from, to] = this.selected();
    const { head, anchor } = selection.main;

    const built: HTMLElement[] = [];
    for (let row = first; row < Math.min(rows, first + visible); row++) {
      const start = row * ROW;
      const bytes = toBytes(doc.sliceString(start, Math.min(doc.length, start + ROW), "\n"));
      const line = document.createElement("div");
      line.className = "hex-row";
      line.style.top = `${row * ROW_HEIGHT}px`;
      const offset = document.createElement("span");
      offset.className = "hex-offset";
      offset.textContent = start.toString(16).toUpperCase().padStart(8, "0");
      const hex = document.createElement("span");
      hex.className = "hex-bytes";
      const text = document.createElement("span");
      text.className = "hex-text";
      for (let column = 0; column < ROW; column++) {
        const at = start + column;
        const byte = bytes[column];
        for (const [pane, parent] of [
          ["hex", hex],
          ["text", text],
        ] as const) {
          const cell = document.createElement("span");
          cell.dataset.at = String(at);
          cell.dataset.pane = pane;
          const shown = pane === "hex" ? hexByte : printable;
          cell.textContent = byte === undefined ? (pane === "hex" ? "  " : " ") : shown(byte);
          if (anchor !== head && at >= from && at < to) cell.classList.add("hex-selected");
          if (at === head) {
            cell.classList.add(pane === this.pane ? "hex-cursor" : "hex-shadow");
            if (pane === "hex" && this.pane === "hex" && this.low) cell.classList.add("hex-low");
          }
          parent.append(cell);
        }
      }
      line.append(offset, hex, text);
      built.push(line);
    }
    this.spacer.replaceChildren(...built);
  }

  // ------------------------------------------------------------- moving --

  private get head(): number {
    return this.target?.state.selection.main.head ?? 0;
  }

  /** The bytes selected, as `[from, to)`: with no selection, the one at the cursor. */
  private selected(): [number, number] {
    if (!this.target) return [0, 0];
    const { anchor, head } = this.target.state.selection.main;
    const length = this.target.state.doc.length;
    return [Math.min(anchor, head), Math.min(length, Math.max(anchor, head) + 1)];
  }

  private select(anchor: number, head: number): void {
    const target = this.target;
    if (!target) return;
    const clamp = (at: number) => Math.max(0, Math.min(at, target.state.doc.length));
    this.low = false;
    target.dispatch({ selection: EditorSelection.single(clamp(anchor), clamp(head)) });
    this.reveal();
  }

  private move(to: number, extend: boolean): void {
    this.select(extend ? (this.target?.state.selection.main.anchor ?? to) : to, to);
  }

  private reveal(): void {
    const top = Math.floor(this.head / ROW) * ROW_HEIGHT;
    const { scrollTop, clientHeight } = this.scroller;
    if (top < scrollTop) this.scroller.scrollTop = top;
    else if (clientHeight > 0 && top + ROW_HEIGHT > scrollTop + clientHeight) {
      this.scroller.scrollTop = top + ROW_HEIGHT - clientHeight;
    }
    this.draw();
  }

  private toggleInsert(): void {
    this.inserting = !this.inserting;
    this.low = false;
    this.overwriteButton.setAttribute("aria-pressed", String(this.inserting));
    this.onModeChanged();
    this.draw();
  }

  private press(event: MouseEvent): void {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-at]");
    if (!cell) return;
    event.preventDefault();
    this.pane = cell.dataset.pane as Pane;
    this.move(Number(cell.dataset.at), event.shiftKey);
    this.focus();
  }

  private key(event: KeyboardEvent): void {
    if (!this.target) return;
    const length = this.target.state.doc.length;
    const page = Math.max(1, Math.floor(this.scroller.clientHeight / ROW_HEIGHT) - 1) * ROW;
    const command = event.metaKey || event.ctrlKey;
    const rowStart = this.head - (this.head % ROW);
    const moves: Record<string, number> = {
      ArrowLeft: this.head - 1,
      ArrowRight: this.head + 1,
      ArrowUp: this.head >= ROW ? this.head - ROW : this.head,
      ArrowDown: this.head + ROW,
      PageUp: this.head - page,
      PageDown: this.head + page,
      Home: command ? 0 : rowStart,
      End: command ? length : Math.min(length, rowStart + ROW - 1),
    };
    const to = moves[event.key];
    if (to !== undefined) this.move(to, event.shiftKey);
    else if (command || event.altKey) return;
    else if (event.key === "Tab") {
      this.pane = this.pane === "hex" ? "text" : "hex";
      this.low = false;
      this.draw();
    } else if (event.key === "Insert") this.toggleInsert();
    else if (event.key === "Backspace") {
      const [from, end] = this.selected();
      const { anchor, head } = this.target.state.selection.main;
      if (anchor !== head) this.remove(from, end);
      else if (this.inserting) this.remove(this.head - 1, this.head);
      else this.move(this.head - 1, false);
    } else if (event.key === "Delete") this.remove(...this.selected());
    else if (this.pane === "hex" && /^[0-9a-f]$/i.test(event.key)) this.digit(event.key);
    else if (this.pane === "text" && event.key.length === 1) this.write(utf8(event.key));
    else return;
    event.preventDefault();
  }

  // ------------------------------------------------------------ editing --

  private edit(spec: TransactionSpec, cursor: number): void {
    const target = this.target;
    if (!target || target.state.readOnly) return;
    target.dispatch({ ...spec, selection: { anchor: cursor }, userEvent: "input.hex" });
    this.reveal();
  }

  private remove(from: number, to: number): void {
    const length = this.target?.state.doc.length ?? 0;
    if (from < 0 || from >= Math.min(to, length)) return;
    this.low = false;
    this.edit({ changes: { from, to: Math.min(to, length) } }, from);
  }

  /** Puts `bytes` at the cursor, over what is there unless inserting. */
  private write(bytes: string): void {
    const length = this.target?.state.doc.length ?? 0;
    const at = this.head;
    const to = this.inserting ? at : Math.min(length, at + bytes.length);
    this.low = false;
    this.edit({ changes: { from: at, to, insert: bytes } }, at + bytes.length);
  }

  private digit(digit: string): void {
    const target = this.target;
    if (!target || target.state.readOnly) return;
    const at = this.head;
    const value = parseInt(digit, 16);
    const exists = at < target.state.doc.length;
    const old = exists ? target.state.doc.sliceString(at, at + 1, "\n").charCodeAt(0) : 0;
    if (this.low) {
      this.low = false;
      this.edit(
        { changes: { from: at, to: at + 1, insert: fromBytes([(old & 0xf0) | value]) } },
        at + 1,
      );
    } else {
      // A new byte when inserting, or past the end.
      const fresh = this.inserting || !exists;
      const byte = fromBytes([(value << 4) | (fresh ? 0 : old & 0x0f)]);
      this.low = true;
      this.edit({ changes: { from: at, to: fresh ? at : at + 1, insert: byte } }, at);
    }
  }

  private copy(event: ClipboardEvent): void {
    if (!this.target || !event.clipboardData) return;
    const bytes = this.target.state.doc.sliceString(...this.selected(), "\n");
    const text = this.pane === "hex" ? toBytes(bytes).map(hexByte).join(" ") : bytes;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
  }

  private paste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    event.preventDefault();
    if (text === "") return;
    const bytes = this.pane === "hex" ? parseHex(text) : utf8(text);
    if (bytes === null) this.message.textContent = "Not hex bytes";
    else this.write(bytes);
  }

  // ------------------------------------------------------------ finding --

  private boxKey(event: KeyboardEvent, run: () => void): void {
    if (event.key === "Enter") run();
    else if (event.key === "Escape") this.focus();
    else return;
    event.preventDefault();
  }

  private findNext(): void {
    const target = this.target;
    if (!target || this.find.value === "") return;
    const wanted = searchBytes(this.find.value);
    const all = target.state.doc.sliceString(0, target.state.doc.length, "\n");
    const { anchor, head } = target.state.selection.main;
    let at = all.indexOf(wanted, Math.min(anchor, head) + 1);
    if (at < 0) at = all.indexOf(wanted);
    this.message.textContent = at < 0 ? "Not found" : "";
    if (at >= 0) this.select(at, at + wanted.length - 1);
  }

  private goToTyped(): void {
    const offset = parseOffset(this.goto.value);
    const length = this.target?.state.doc.length ?? 0;
    if (offset === null || offset > length) {
      this.message.textContent = "No such offset";
      return;
    }
    this.message.textContent = "";
    this.select(offset, offset);
    this.focus();
  }
}
