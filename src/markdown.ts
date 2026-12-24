// How the active tab shows Markdown (source, live or preview), where its
// links lead, and this window's zoom: of the editor's text, or of the
// formatted Markdown when that is what is in view.

import type { App } from "./app";
import {
  isMarkdownFile,
  linkTarget,
  localPath,
  type MarkdownMode,
  renderMarkdown,
} from "./core/markdown";
import { errorMessage } from "./core/text";
import { markdownScale, pageWidth, pageWidthCss, zoomMarkdown, zoomText } from "./core/zoom";
import type {
  Backend,
  Dialogs,
  EditorPort,
  FormatAction,
  MarkdownBarPort,
  MarkdownBarState,
  PreviewPort,
} from "./ports";
import type { PickerPort } from "./workspace";

export interface MarkdownDeps {
  app: Pick<App, "activeTab" | "setMarkdownMode" | "openPath" | "workspace" | "updateWorkspace">;
  editor: Pick<
    EditorPort,
    "getText" | "setLive" | "setZoom" | "focus" | "format" | "formatState" | "linkUrl"
  >;
  picker: Pick<PickerPort, "ask">;
  preview: PreviewPort;
  bar: MarkdownBarPort;
  backend: Pick<Backend, "openUrl" | "readImage">;
  dialogs: Pick<Dialogs, "showError">;
  /** The font size in settings. */
  fontSize(): number;
  /** Draws rendered Markdown at `scale` times its normal size. */
  setScale(scale: number): void;
  /** Limits the formatted page to a CSS `max-width`. */
  setPageWidth(width: string): void;
}

export class Markdown {
  constructor(private readonly deps: MarkdownDeps) {}

  /** How the active tab is shown; `source` with no tab. */
  get mode(): MarkdownMode {
    return this.deps.app.activeTab?.markdownMode ?? "source";
  }

  /** Shows the active tab as its mode says. Call when tabs or text change. */
  update(): void {
    const tab = this.deps.app.activeTab;
    const mode = this.mode;
    const offered = tab !== null && (mode !== "source" || isMarkdownFile(tab.fileName));
    this.deps.bar.render(offered ? this.barState() : null);
    if (tab === null) {
      this.deps.preview.hide();
      return;
    }
    this.deps.editor.setLive(tab.id, mode === "live");
    if (mode === "preview") {
      this.deps.preview.show(tab.id, renderMarkdown(this.deps.editor.getText(tab.id)));
    } else {
      this.deps.preview.hide();
    }
  }

  setMode(mode: MarkdownMode): void {
    if (this.deps.app.activeTab === null) return;
    this.deps.app.setMarkdownMode(mode);
    if (mode !== "preview") this.deps.editor.focus();
  }

  /** Into `mode`, or back to the source if already there. */
  toggle(mode: "live" | "preview"): void {
    this.setMode(this.mode === mode ? "source" : mode);
  }

  /** Leaves the preview, for commands that act on the text. */
  showText(): void {
    if (this.mode === "preview") this.setMode("source");
  }

  // ---------------------------------------------------------------- zoom --

  zoomBy(delta: number): void {
    const { zoom, markdownZoom } = this.deps.app.workspace;
    if (this.mode === "source") {
      this.deps.app.updateWorkspace({ zoom: zoomText(this.deps.fontSize(), zoom, delta) });
    } else {
      this.deps.app.updateWorkspace({ markdownZoom: zoomMarkdown(markdownZoom, delta) });
    }
    this.applyZoom();
  }

  zoomReset(): void {
    this.deps.app.updateWorkspace(this.mode === "source" ? { zoom: 0 } : { markdownZoom: 0 });
    this.applyZoom();
  }

  /** Applies this window's zoom, e.g. once its session is restored. */
  applyZoom(): void {
    this.deps.editor.setZoom(this.deps.app.workspace.zoom);
    this.deps.setScale(this.scale());
    this.deps.setPageWidth(pageWidthCss(this.width()));
    this.update();
  }

  // --------------------------------------------------------------- width --

  /** Sets the width of the formatted page; `null` puts back the normal one. */
  setWidth(width: number | null): void {
    this.deps.app.updateWorkspace({ markdownWidth: width === null ? null : pageWidth(width) });
    this.deps.setPageWidth(pageWidthCss(this.width()));
    // The text rewraps: the editor has to measure it again.
    this.deps.editor.setZoom(this.deps.app.workspace.zoom);
    // Not `update`: a dragged slider must not render the page at every step.
    this.deps.bar.render(this.barState());
  }

  private width(): number {
    return pageWidth(this.deps.app.workspace.markdownWidth);
  }

  private barState(): MarkdownBarState {
    const format = this.mode === "live" ? this.deps.editor.formatState() : null;
    return { mode: this.mode, scale: this.scale(), width: this.width(), format };
  }

  // ---------------------------------------------------------- formatting --

  /** Keeps the toolbar in step with the cursor. */
  selectionChanged(): void {
    if (this.mode === "live") this.deps.bar.render(this.barState());
  }

  format(action: FormatAction): void {
    this.deps.editor.format(action);
    this.selectionChanged();
  }

  /** Asks for an image's address and description and puts it at the cursor. */
  async insertImage(): Promise<void> {
    const tab = this.deps.app.activeTab?.id;
    const { picker } = this.deps;
    const src = await picker.ask({ placeholder: "Image address or file path" });
    if (src === null) return;
    const alt = await picker.ask({ placeholder: "Image description", allowEmpty: true });
    if (alt !== null && this.deps.app.activeTab?.id === tab) {
      this.format({ kind: "image", src, alt });
    }
  }

  /** Asks for the address of the link at the cursor; empty removes it. */
  async editLink(): Promise<void> {
    const tab = this.deps.app.activeTab?.id;
    const url = await this.deps.picker.ask({
      placeholder: "Link address (empty removes the link)",
      initial: this.deps.editor.linkUrl(),
      allowEmpty: true,
    });
    // Not into another tab, should it have changed while we asked.
    if (url !== null && this.deps.app.activeTab?.id === tab) this.format({ kind: "link", url });
  }

  private scale(): number {
    return markdownScale(this.deps.app.workspace.markdownZoom);
  }

  // --------------------------------------------------------------- links --

  /** Follows a link of the active document; anchors are left to the view. */
  async openLink(href: string): Promise<void> {
    const tab = this.deps.app.activeTab;
    if (tab === null) return;
    const target = linkTarget(href, tab.documentPath);
    try {
      if (target?.kind === "web") await this.deps.backend.openUrl(target.url);
      else if (target?.kind === "anchor") this.deps.preview.reveal(target.id);
      else if (target?.kind === "file") await this.deps.app.openPath(target.path);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  /** An image beside the active document; web images are not fetched. */
  async loadImage(src: string): Promise<string | null> {
    const path = localPath(src, this.deps.app.activeTab?.documentPath ?? null);
    if (path === null) return null;
    try {
      return await this.deps.backend.readImage(path);
    } catch (error) {
      console.warn(`cannot show image ${src}`, error);
      return null;
    }
  }
}
