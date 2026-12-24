// The bar above a Markdown tab: the page width and zoom of the formatted
// text, and the Source, Live and Preview views.

import type { MarkdownMode } from "../core/markdown";
import { PAGE_WIDTH } from "../core/zoom";
import type {
  BlockStyle,
  FormatAction,
  InlineStyle,
  ListAction,
  MarkdownBarPort,
  MarkdownBarState,
} from "../ports";

export interface MarkdownBarHandlers {
  onMode(mode: MarkdownMode): void;
  onZoom(steps: number): void;
  onZoomReset(): void;
  /** The page width was dragged; `null` asks for the normal one. */
  onWidth(width: number | null): void;
  /** The slider was let go of. */
  onWidthDone(): void;
  onFormat(action: FormatAction): void;
  /** The paragraph style button: offers the styles, `current` checked. */
  onStyleMenu(current: BlockStyle): void;
  onLink(): void;
  /** The insert button: offers what can be put in at the cursor. */
  onInsertMenu(inCell: boolean): void;
}

// 16×16 line icons: `</>`, a pencil and an eye.
const ICONS = {
  code: "M5.5 4 1.8 8l3.7 4M10.5 4l3.7 4-3.7 4",
  link: "M6.5 9.5l3-3M7.5 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M8.5 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1",
  source: "M5.5 4 1.8 8l3.7 4M10.5 4l3.7 4-3.7 4",
  live: "M2.5 13.5l.8-3.2 7.6-7.6a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2l-7.6 7.6zM9.8 3.8l2.4 2.4",
  preview:
    "M1.5 8S3.8 3.5 8 3.5 14.5 8 14.5 8 12.2 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  // A page with arrows to its sides.
  width: "M1.5 3v10M14.5 3v10M4 8h8M6 6 4 8l2 2M10 6l2 2-2 2",
};

export const BLOCK_STYLES: [BlockStyle, string][] = [
  ["text", "Text"],
  ["h1", "Heading 1"],
  ["h2", "Heading 2"],
  ["h3", "Heading 3"],
  ["h4", "Heading 4"],
  ["h5", "Heading 5"],
  ["h6", "Heading 6"],
  ["bullet", "Bulleted List"],
  ["ordered", "Numbered List"],
  ["task", "Task List"],
  ["quote", "Quote"],
  ["code", "Code Block"],
];

/** Inline styles: what the button shows and its tooltip. */
const INLINE: [InlineStyle, string, string][] = [
  ["strong", "B", "Bold (⌘B)"],
  ["emphasis", "I", "Italic (⌘I)"],
  ["strike", "S", "Strikethrough (⇧⌘X)"],
];

const LIST: [ListAction, string, string][] = [
  ["outdent", "⇤", "Outdent list item (⇧Tab)"],
  ["indent", "⇥", "Indent list item (Tab)"],
  ["up", "↑", "Move list item up (⌥↑)"],
  ["down", "↓", "Move list item down (⌥↓)"],
];

const MODES: [MarkdownMode, string][] = [
  ["source", "Source: the Markdown text"],
  ["live", "Live: edit with formatting shown (⌥⌘V)"],
  ["preview", "Preview: the rendered page (⇧⌘V)"],
];

export class MarkdownBar implements MarkdownBarPort {
  private readonly modes = new Map<MarkdownMode, HTMLButtonElement>();
  private readonly page: HTMLElement;
  private readonly slider: HTMLInputElement;
  private readonly percent: HTMLButtonElement;
  private readonly toolbar: HTMLElement;
  private readonly style: HTMLButtonElement;
  private readonly inline = new Map<InlineStyle | "link", HTMLButtonElement>();
  private block: BlockStyle = "text";
  private inCell = false;
  private readonly list: HTMLButtonElement[] = [];
  private readonly insert: HTMLButtonElement;

  constructor(
    private readonly root: HTMLElement,
    handlers: MarkdownBarHandlers,
  ) {
    const group = document.createElement("div");
    group.className = "markdown-modes";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Markdown view");
    for (const [mode, title] of MODES) {
      const element = button(title, () => handlers.onMode(mode));
      element.dataset.mode = mode;
      element.append(icon(ICONS[mode]));
      this.modes.set(mode, element);
      group.append(element);
    }

    const width = document.createElement("label");
    width.className = "markdown-width";
    width.title = "Page width (double-click for the normal width)";
    this.slider = document.createElement("input");
    this.slider.type = "range";
    this.slider.min = String(PAGE_WIDTH.min);
    this.slider.max = String(PAGE_WIDTH.max);
    this.slider.step = String(PAGE_WIDTH.step);
    this.slider.setAttribute("aria-label", "Page width");
    this.slider.addEventListener("input", () => handlers.onWidth(Number(this.slider.value)));
    this.slider.addEventListener("change", () => handlers.onWidthDone());
    this.slider.addEventListener("dblclick", () => handlers.onWidth(null));
    width.append(icon(ICONS.width), this.slider);

    const zoom = document.createElement("div");
    zoom.className = "markdown-zoom";
    this.percent = button("Actual size (⌘0)", () => handlers.onZoomReset());
    this.percent.className = "markdown-percent";
    const out = button("Zoom out (⌘−)", () => handlers.onZoom(-1));
    out.textContent = "−";
    const into = button("Zoom in (⌘=)", () => handlers.onZoom(1));
    into.textContent = "+";
    zoom.append(out, this.percent, into);

    // What only the formatted views have.
    this.page = document.createElement("div");
    this.page.className = "markdown-page";
    this.page.append(width, zoom);
    // Formatting, in live mode.
    this.toolbar = document.createElement("div");
    this.toolbar.className = "markdown-toolbar";
    this.toolbar.setAttribute("role", "toolbar");
    this.toolbar.setAttribute("aria-label", "Formatting");
    this.style = button("Paragraph style", () => handlers.onStyleMenu(this.block));
    this.style.className = "markdown-style";
    this.toolbar.append(this.style);
    for (const [style, label, title] of INLINE) {
      const element = button(title, () => handlers.onFormat({ kind: "inline", style }));
      element.dataset.format = style;
      element.textContent = label;
      this.inline.set(style, element);
      this.toolbar.append(element);
    }
    const code = button("Code (⌘E)", () => handlers.onFormat({ kind: "inline", style: "code" }));
    code.dataset.format = "code";
    code.append(icon(ICONS.code));
    this.inline.set("code", code);
    const link = button("Link", () => handlers.onLink());
    link.dataset.format = "link";
    link.append(icon(ICONS.link));
    this.inline.set("link", link);
    this.toolbar.append(code, link);
    for (const [action, label, title] of LIST) {
      const element = button(title, () => handlers.onFormat({ kind: "list", action }));
      element.dataset.list = action;
      element.textContent = label;
      this.list.push(element);
      this.toolbar.append(element);
    }
    this.insert = button("Insert", () => handlers.onInsertMenu(this.inCell));
    this.insert.className = "markdown-insert";
    this.insert.textContent = "+ Insert ▾";
    this.toolbar.append(this.insert);

    root.replaceChildren(this.toolbar, this.page, group);
  }

  render(state: MarkdownBarState | null): void {
    this.root.hidden = state === null;
    if (state === null) return;
    for (const [mode, element] of this.modes) {
      element.setAttribute("aria-pressed", String(mode === state.mode));
    }
    this.page.hidden = state.mode === "source";
    const { format } = state;
    this.toolbar.hidden = format === null;
    if (format !== null) {
      this.block = format.block;
      const name = BLOCK_STYLES.find(([style]) => style === format.block)?.[1] ?? "Text";
      this.style.textContent = `${name} ▾`;
      this.inCell = format.cell;
      this.style.disabled = format.readOnly || format.cell;
      this.insert.disabled = format.readOnly;
      for (const element of this.list) {
        element.disabled = format.readOnly || format.cell || !format.list;
      }
      for (const [style, element] of this.inline) {
        const on = style === "link" ? format.link : format.inline.includes(style);
        element.setAttribute("aria-pressed", String(on));
        element.disabled = format.readOnly;
      }
    }
    this.slider.value = String(state.width);
    this.percent.textContent = `${Math.round(state.scale * 100)}%`;
  }
}

function button(title: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.title = title;
  element.setAttribute("aria-label", title);
  element.tabIndex = -1;
  // The text keeps the focus.
  element.addEventListener("mousedown", (event) => event.preventDefault());
  element.addEventListener("click", action);
  return element;
}

function icon(path: string): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(namespace, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}
