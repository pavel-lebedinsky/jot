// What the rest of the app needs to know about the repository the open
// folder is in: the latest status, and how the app's absolute paths map to
// Git's repository-relative ones. The git entries of every context menu are
// built from here.

import type { GitStates } from "./core/gitstatus";
import { relativeTo } from "./core/repopath";
import { joinPath } from "./core/text";
import type { GitStatus } from "./core/types";
import type { GitItem, GitMenuActions } from "./menus";

/** What the git menu entries do, in the terms of the app's controllers. */
export interface GitContextActions {
  /** History of an absolute path; `folder` for a directory. */
  showHistory(path: string, scope: "file" | "folder"): void;
  compareWithLastCommit(path: string): void;
  compareWithBranch(path: string): void;
  annotate(): void;
  /** These take repository-relative paths. */
  resolve(relative: string): void;
  commit(relatives: string[]): void;
  add(relatives: string[]): void;
  rollback(relatives: string[]): void;
}

export class GitContext {
  private latest: GitStatus | null = null;
  private states: GitStates | null = null;

  /** The latest status, `null` outside a repository. */
  get status(): GitStatus | null {
    return this.latest;
  }

  setStatus(status: GitStatus | null): void {
    this.latest = status;
    if (status === null) this.states = null;
  }

  setStates(states: GitStates | null): void {
    this.states = states;
  }

  /** `path` relative to the repository's top folder (`""` for the top itself), or `null` outside it. */
  relative(path: string): string | null {
    return this.latest === null ? null : relativeTo(this.latest.root, path);
  }

  /** The paths inside the repository, relative to its top folder; the rest are dropped. */
  relatives(paths: readonly string[]): string[] {
    return paths.flatMap((path) => this.relative(path) ?? []);
  }

  /** The absolute path of a repository-relative one; `null` outside a repository. */
  absolute(relative: string): string | null {
    return this.latest === null ? null : joinPath(this.latest.root, relative);
  }

  /** A path as the context menus describe it. */
  item(path: string, isDir: boolean): GitItem {
    if (this.relative(path) === null) return { path, isDir, state: null };
    return { path, isDir, state: this.states?.get(path) ?? "clean" };
  }

  /** The git menu entries' actions, given absolute paths. */
  menuActions(actions: GitContextActions): GitMenuActions {
    return {
      showHistory: (path, isDir) => actions.showHistory(path, isDir ? "folder" : "file"),
      compareWithLastCommit: (path) => actions.compareWithLastCommit(path),
      compareWithBranch: (path) => actions.compareWithBranch(path),
      annotate: () => actions.annotate(),
      resolve: (path) => {
        const relative = this.relative(path);
        if (relative !== null) actions.resolve(relative);
      },
      commit: (paths) => actions.commit(this.relatives(paths)),
      add: (paths) => actions.add(this.relatives(paths)),
      rollback: (paths) => actions.rollback(this.relatives(paths)),
    };
  }
}
