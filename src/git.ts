// Git state for a window's folder: asks the backend for the status and
// hands the result to the file tree and the status bar. Refreshes never
// overlap; one requested during another runs right after it.

import { buildStates, type GitStates, type GitSummary, summarize } from "./core/gitstatus";
import type { GitDetection, GitStatus } from "./core/types";
import type { Backend } from "./ports";

export interface GitView {
  /** `null` when the folder has no repository. */
  setStates(states: GitStates | null): void;
  /** `null` when there is nothing to show: no folder, or no repository. */
  setSummary(summary: GitSummary | null): void;
}

export interface GitDeps {
  backend: Pick<Backend, "gitStatus">;
  /** The window's folder now. */
  folder(): string | null;
  view: GitView;
  /** Called with every status read (`null`: no repository, or no folder). */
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

  private show(detection: GitDetection | null): void {
    if (detection?.kind === "unavailable") {
      // Not shown, but a developer can find out why Git features are missing.
      console.info(`Git is not used: ${detection.reason}`);
    }
    const repository = detection?.kind === "repository" ? detection : null;
    this.deps.onStatus?.(repository);
    this.deps.view.setStates(repository === null ? null : buildStates(repository));
    this.deps.view.setSummary(detection === null ? null : summarize(detection));
  }
}
