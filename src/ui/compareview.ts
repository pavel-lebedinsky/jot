// Shows diffs, merges and folder comparisons over the tabs and editor of
// this window, and returns focus to the editor afterwards. Views stack: a
// file opened from a folder comparison covers the list until it is closed.

import type {
  CompareViewPort,
  Diff3Request,
  Diff3Result,
  DiffRequest,
  DiffResult,
  FolderRequest,
  MergeOutcome,
  MergeRequest,
} from "../compare";
import { showDiff3 } from "./diff3view";
import { showDiff } from "./diffview";
import { showFolders } from "./folderview";
import { showLog } from "./logview";
import { type MergeEnvironment, showMerge } from "./mergeview";
import type { LogSession } from "../gitlog";
import type { ContextMenuPort } from "../ports";

export class CompareView implements CompareViewPort {
  private readonly layers: HTMLElement[] = [];

  constructor(
    private readonly host: HTMLElement,
    private readonly env: MergeEnvironment,
    private readonly onClosed: () => void,
    private readonly menu: ContextMenuPort,
  ) {
    host.hidden = true;
  }

  get isOpen(): boolean {
    return this.layers.length > 0;
  }

  showDiff(request: DiffRequest): Promise<DiffResult> {
    return this.around((layer) => showDiff(layer, request, this.env));
  }

  showDiff3(request: Diff3Request): Promise<Diff3Result> {
    return this.around((layer) => showDiff3(layer, request, this.env));
  }

  showFolders(request: FolderRequest): Promise<void> {
    return this.around((layer) => showFolders(layer, request));
  }

  showLog(session: LogSession): Promise<void> {
    return this.around((layer) => showLog(layer, session, this.menu));
  }

  showMerge(request: MergeRequest): Promise<MergeOutcome> {
    return this.around((layer) => showMerge(layer, request, this.env));
  }

  private async around<T>(show: (layer: HTMLElement) => Promise<T>): Promise<T> {
    const layer = document.createElement("div");
    layer.className = "compare-layer";
    const below = this.layers.at(-1);
    if (below) below.hidden = true;
    this.layers.push(layer);
    this.host.append(layer);
    this.host.hidden = false;
    try {
      return await show(layer);
    } finally {
      layer.remove();
      this.layers.pop();
      const uncovered = this.layers.at(-1);
      if (uncovered) {
        uncovered.hidden = false;
      } else {
        this.host.hidden = true;
        this.onClosed();
      }
    }
  }
}
