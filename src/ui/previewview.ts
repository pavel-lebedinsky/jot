// The rendered Markdown of the active tab, covering the editor.

import type { PreviewPort } from "../ports";

export interface PreviewHandlers {
  openLink(href: string): void;
  loadImage(src: string): Promise<string | null>;
  onZoom(steps: number): void;
  /** The text is in view again. */
  onHidden(): void;
}

export class PreviewView implements PreviewPort {
  private readonly body: HTMLElement;
  /** Where each tab was scrolled to. */
  private readonly scrolled = new Map<string, number>();
  private shown: string | null = null;
  private html = "";

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: PreviewHandlers,
  ) {
    root.tabIndex = 0;
    this.body = document.createElement("div");
    this.body.className = "markdown-body";
    root.replaceChildren(this.body);

    root.addEventListener("scroll", () => {
      if (this.shown !== null) this.scrolled.set(this.shown, root.scrollTop);
    });
    // The webview must never navigate away: every link is handled here.
    for (const type of ["click", "auxclick"] as const) {
      root.addEventListener(type, (event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (!link) return;
        event.preventDefault();
        const href = link.getAttribute("href");
        if (href !== null) handlers.openLink(href);
      });
    }
    // Cmd (or Ctrl) + wheel zooms, one step per notch.
    root.addEventListener(
      "wheel",
      (event) => {
        if (!(event.metaKey || event.ctrlKey) || event.deltaY === 0) return;
        event.preventDefault();
        handlers.onZoom(event.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
  }

  /** Shows the rendered `html` of tab `id`, keeping its scroll position. */
  show(id: string, html: string, focus = true): void {
    const appeared = this.root.hidden || this.shown !== id;
    this.root.hidden = false;
    this.shown = id;
    if (html !== this.html) {
      this.html = html;
      this.body.innerHTML = html;
      this.loadImages();
    }
    if (appeared) {
      this.root.scrollTop = this.scrolled.get(id) ?? 0;
      if (focus) this.root.focus();
    }
  }

  hide(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.handlers.onHidden();
  }

  /** Scrolls to the heading with anchor `id`. */
  reveal(id: string): void {
    const headings = this.body.querySelectorAll<HTMLElement>("[id]");
    [...headings].find((heading) => heading.id === id)?.scrollIntoView({ block: "start" });
  }

  private loadImages(): void {
    for (const image of this.body.querySelectorAll<HTMLImageElement>("img[data-src]")) {
      void this.handlers.loadImage(image.dataset.src ?? "").then((source) => {
        if (source !== null) image.src = source;
      });
    }
  }
}
