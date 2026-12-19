// Git state for a window's folder: asks the backend for the status and
// hands the result to the file tree and the status bar. Refreshes never
// overlap; one requested during another runs right after it.

import { branchLabel, branchTooltip, buildStates, type GitStates, isDirty } from "./core/gitstatus";
import type { GitStatus } from "./core/types";
import type { Backend } from "./ports";

export interface GitView {
  /** `null` when the folder is not a repository. */
  setStates(states: GitStates | null): void;
  setBranch(label: string | null, tooltip: string): void;
}

export interface GitDeps {
  backend: Pick<Backend, "gitStatus">;
  /** The window's folder now. */
  folder(): string | null;
  view: GitView;
  /** Called with every status read (`null`: not a repository). */
  onStatus?(status: GitStatus | null): void;
}

export class Git {
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly deps: GitDeps) {}

  /** Reads the status again, soon. */
  refresh(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async loop(): Promise<void> {
    do {
      this.again = false;
      await this.load();
    } while (this.requestedMeanwhile());
  }

  /** Whether `refresh` was called while the status was being read. */
  private requestedMeanwhile(): boolean {
    return this.again;
  }

  private async load(): Promise<void> {
    const folder = this.deps.folder();
    if (folder === null) {
      this.show(null);
      return;
    }
    try {
      this.show(await this.deps.backend.gitStatus(folder));
    } catch (error) {
      // Keep what is shown: a failed refresh should not blank the colors.
      console.warn("cannot read the Git status", error);
    }
  }

  private show(status: GitStatus | null): void {
    this.deps.onStatus?.(status);
    if (status === null) {
      this.deps.view.setStates(null);
      this.deps.view.setBranch(null, "");
      return;
    }
    const dirty = isDirty(status);
    this.deps.view.setStates(buildStates(status));
    this.deps.view.setBranch(
      branchLabel(status.branch, dirty) + (status.truncated ? " (partial)" : ""),
      branchTooltip(status.branch, dirty),
    );
  }
}
