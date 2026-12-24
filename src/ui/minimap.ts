// A small picture of the whole document beside the editor, to find the way in
// a big file: click to go somewhere, drag the slider to scroll. Only the lines
// on the map are drawn, so its cost does not grow with the file.

import { syntaxTree } from "@codemirror/language";
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { classHighlighter, highlightTree } from "@lezer/highlight";

import { dragged, lineAtY, MAP_LINE, type MapView, mapStart, slider } from "../core/minimap";
import { changeMarkerLines } from "./changegutter";

/** As in the stylesheet. */
const WIDTH = 90;
/** Characters across; what is beyond is not drawn. */
const COLUMNS = 100;

/** Highlighting classes, and the colour variable each is drawn with. */
const COLORS: [string, string][] = [
  ["tok-comment", "--text-muted"],
  ["tok-keyword", "--icon-purple"],
  ["tok-string", "--icon-green"],
  ["tok-number", "--icon-orange"],
  ["tok-atom", "--icon-orange"],
  ["tok-typeName", "--icon-yellow"],
  ["tok-className", "--icon-yellow"],
  ["tok-propertyName", "--icon-cyan"],
  ["tok-definition", "--icon-blue"],
  ["tok-heading", "--icon-blue"],
  ["tok-link", "--icon-blue"],
];
const CHANGES: Record<string, string> = {
  added: "--git-added",
  modified: "--git-modified",
  deleted: "--danger",
};

class Minimap {
  private readonly dom = document.createElement("div");
  private readonly canvas = document.createElement("canvas");
  private readonly thumb = document.createElement("div");
  private readonly resize: ResizeObserver | null;
  private frame = 0;

  constructor(private readonly view: EditorView) {
    this.dom.className = "cm-minimap";
    this.dom.setAttribute("aria-hidden", "true");
    this.thumb.className = "cm-minimap-slider";
    this.dom.append(this.canvas, this.thumb);
    view.dom.append(this.dom);
    view.scrollDOM.addEventListener("scroll", this.schedule, { passive: true });
    this.dom.addEventListener("pointerdown", this.press);
    this.dom.addEventListener("wheel", this.wheel, { passive: true });
    this.resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(this.schedule);
    this.resize?.observe(view.scrollDOM);
    this.schedule();
  }

  update(): void {
    this.schedule();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.schedule);
    this.dom.remove();
  }

  /** Draws on the next frame, however often it is asked. */
  private readonly schedule = (): void => {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  };

  /** The line, with its fraction, at `height` in the editor's content. */
  private lineAtHeight(height: number): number {
    const block = this.view.lineBlockAtHeight(height);
    const line = this.view.state.doc.lineAt(block.from).number - 1;
    const part = block.height > 0 ? (height - block.top) / block.height : 0;
    return line + Math.max(0, Math.min(1, part));
  }

  private geometry(): MapView {
    const { scrollTop, clientHeight } = this.view.scrollDOM;
    return {
      lines: this.view.state.doc.lines,
      height: clientHeight,
      first: this.lineAtHeight(scrollTop),
      last: this.lineAtHeight(scrollTop + clientHeight),
    };
  }

  private draw(): void {
    const { view, canvas } = this;
    // Below any panel, such as search.
    this.dom.style.top = `${view.scrollDOM.offsetTop}px`;
    this.dom.style.height = `${view.scrollDOM.clientHeight}px`;
    // Left of the scrollbar.
    this.dom.style.right = `${view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth}px`;
    const map = this.geometry();
    const { top, height } = slider(map);
    this.thumb.style.top = `${top}px`;
    this.thumb.style.height = `${height}px`;

    const width = this.dom.clientWidth;
    const context = canvas.getContext("2d");
    if (!context || width === 0 || map.height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = map.height * ratio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${map.height}px`;
    context.scale(ratio, ratio);

    const style = getComputedStyle(view.dom);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const text = color("--text");

    const { doc } = view.state;
    const start = mapStart(map);
    const firstLine = Math.floor(start) + 1;
    const lastLine = Math.min(doc.lines, Math.ceil(start + map.height / MAP_LINE) + 1);
    const from = doc.line(firstLine).from;
    const to = doc.line(lastLine).to;
    const yOf = (line: number) => (line - 1 - start) * MAP_LINE;
    const step = (width - 6) / COLUMNS;

    const tokens: { from: number; to: number; color: string }[] = [];
    highlightTree(
      syntaxTree(view.state),
      classHighlighter,
      (a, b, classes) => {
        const found = COLORS.find(([name]) => classes.includes(name));
        if (found) tokens.push({ from: a, to: b, color: color(found[1]) });
      },
      from,
      to,
    );

    let token = 0;
    context.globalAlpha = 0.75;
    for (let number = firstLine; number <= lastLine; number++) {
      const line = doc.line(number);
      let column = 0;
      for (let at = 0; at < line.length && column < COLUMNS; at++) {
        const char = line.text.charCodeAt(at);
        if (char === 9) {
          column += view.state.tabSize - (column % view.state.tabSize);
          continue;
        }
        if (char !== 32) {
          const pos = line.from + at;
          while (token < tokens.length && (tokens[token]?.to ?? 0) <= pos) token++;
          const current = tokens[token];
          context.fillStyle = current && current.from <= pos ? current.color : text;
          context.fillRect(3 + column * step, yOf(number), step, MAP_LINE - 1);
        }
        column++;
      }
    }

    // What matches the search, while its panel is open.
    const query = getSearchQuery(view.state);
    if (searchPanelOpen(view.state) && query.search !== "" && query.valid) {
      context.globalAlpha = 0.55;
      context.fillStyle = color("--icon-yellow");
      const matches = query.getCursor(view.state, from, to);
      for (let next = matches.next(); !next.done; next = matches.next()) {
        context.fillRect(0, yOf(doc.lineAt(next.value.from).number), width, MAP_LINE);
      }
    }

    context.globalAlpha = 1;
    // Lines changed since the last commit, down the left edge.
    for (const [number, kind] of changeMarkerLines(view.state)) {
      if (number < firstLine || number > lastLine) continue;
      context.fillStyle = color(CHANGES[kind] ?? "--git-modified");
      context.fillRect(0, yOf(number), 2, MAP_LINE);
    }
    context.fillStyle = color("--accent");
    context.fillRect(0, yOf(doc.lineAt(view.state.selection.main.head).number), width, 1);
  }

  private scrollToLine(line: number): void {
    const { doc } = this.view.state;
    const whole = Math.floor(line);
    const block = this.view.lineBlockAt(doc.line(Math.min(doc.lines, whole + 1)).from);
    this.view.scrollDOM.scrollTop = block.top + (line - whole) * block.height;
  }

  private readonly press = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    // The text keeps the focus.
    event.preventDefault();
    const y = event.clientY - this.dom.getBoundingClientRect().top;
    let map = this.geometry();
    const { top, height } = slider(map);
    if (y < top || y > top + height) {
      // Outside the slider: that place comes to the middle of the screen.
      this.scrollToLine(Math.max(0, lineAtY(map, y) - (map.last - map.first) / 2));
      map = this.geometry();
    }
    const from = event.clientY;
    const move = (next: PointerEvent) => this.scrollToLine(dragged(map, next.clientY - from));
    const release = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      this.dom.classList.remove("cm-minimap-dragging");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    this.dom.classList.add("cm-minimap-dragging");
  };

  private readonly wheel = (event: WheelEvent): void => {
    // With a modifier the wheel zooms.
    if (!event.metaKey && !event.ctrlKey) this.view.scrollDOM.scrollTop += event.deltaY;
  };
}

export function minimap(): Extension {
  return [
    ViewPlugin.fromClass(Minimap),
    EditorView.editorAttributes.of({ class: "cm-has-minimap" }),
    // The cursor is not scrolled to where the map would cover it.
    EditorView.scrollMargins.of(() => ({ right: WIDTH })),
  ];
}
