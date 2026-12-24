// The bar above a Markdown tab: Source, Live or Preview, and the zoom of the
// formatted text.

import type { MarkdownMode } from "../core/markdown";
import type { MarkdownBarPort, MarkdownBarState } from "../ports";

export interface MarkdownBarHandlers {
  onMode(mode: MarkdownMode): void;
  onZoom(steps: number): void;
  onZoomReset(): void;
}

const MODES: [MarkdownMode, string, string][] = [
  ["source", "Source", "The Markdown text"],
  ["live", "Live", "Edit with formatting shown (⌥⌘V)"],
  ["preview", "Preview", "The rendered page (⇧⌘V)"],
];

export class MarkdownBar implements MarkdownBarPort {
  private readonly modes = new Map<MarkdownMode, HTMLButtonElement>();
  private readonly zoom: HTMLElement;
  private readonly percent: HTMLButtonElement;

  constructor(
    private readonly root: HTMLElement,
    handlers: MarkdownBarHandlers,
  ) {
    const group = document.createElement("div");
    group.className = "markdown-modes";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Markdown view");
    for (const [mode, label, title] of MODES) {
      const element = button(label, title, () => handlers.onMode(mode));
      this.modes.set(mode, element);
      group.append(element);
    }
    this.zoom = document.createElement("div");
    this.zoom.className = "markdown-zoom";
    this.percent = button("100%", "Actual size (⌘0)", () => handlers.onZoomReset());
    this.zoom.append(
      button("−", "Zoom out (⌘−)", () => handlers.onZoom(-1)),
      this.percent,
      button("+", "Zoom in (⌘=)", () => handlers.onZoom(1)),
    );
    root.replaceChildren(this.zoom, group);
  }

  render(state: MarkdownBarState | null): void {
    this.root.hidden = state === null;
    if (state === null) return;
    for (const [mode, element] of this.modes) {
      element.setAttribute("aria-pressed", String(mode === state.mode));
    }
    this.zoom.hidden = state.mode === "source";
    this.percent.textContent = `${Math.round(state.scale * 100)}%`;
  }
}

function button(label: string, title: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.title = title;
  element.tabIndex = -1;
  // The text keeps the focus.
  element.addEventListener("mousedown", (event) => event.preventDefault());
  element.addEventListener("click", action);
  return element;
}
