// Shows a diff or merge over the tabs and editor of this window, one at a
// time, and returns focus to the editor afterwards.

import type {
  CompareViewPort,
  DiffRequest,
  DiffResult,
  MergeOutcome,
  MergeRequest,
} from "../compare";
import { showDiff } from "./diffview";
import { type MergeEnvironment, showMerge } from "./mergeview";

export class CompareView implements CompareViewPort {
  private open = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly env: MergeEnvironment,
    private readonly onClosed: () => void,
  ) {
    host.hidden = true;
  }

  get isOpen(): boolean {
    return this.open;
  }

  showDiff(request: DiffRequest): Promise<DiffResult> {
    return this.around(() => showDiff(this.host, request, this.env));
  }

  showMerge(request: MergeRequest): Promise<MergeOutcome> {
    return this.around(() => showMerge(this.host, request, this.env));
  }

  private async around<T>(show: () => Promise<T>): Promise<T> {
    this.open = true;
    this.host.hidden = false;
    try {
      return await show();
    } finally {
      this.host.hidden = true;
      this.open = false;
      this.onClosed();
    }
  }
}
