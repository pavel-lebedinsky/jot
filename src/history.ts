// Looking back: a file's history, the repository log, and comparing a file
// with other branches and revisions. Lists are pickers; a commit's change
// opens in the diff view.

import type { Compare } from "./compare";
import { GitLog, type LogOptions } from "./gitlog";
import { changeLabel, changeStatusName, orderBranches, shortHash } from "./core/githistory";
import { basename, errorMessage, joinPath } from "./core/text";
import type { FileChange, FileVersion, GitCommit, GitStatus } from "./core/types";
import type { Backend, Clipboard, Dialogs } from "./ports";
import type { PickerPort } from "./workspace";

export interface HistoryDeps {
  backend: Pick<
    Backend,
    | "gitLog"
    | "gitCommitChanges"
    | "gitDiffNames"
    | "gitShowFile"
    | "gitRelativePath"
    | "gitBranches"
    | "gitCreateBranch"
  >;
  dialogs: Pick<Dialogs, "showError" | "showInfo">;
  picker: PickerPort;
  clipboard: Pick<Clipboard, "writeText">;
  compare: Pick<Compare, "versions" | "showLog">;
  status(): GitStatus | null;
  /** The file open in the active tab, if it has a path. */
  activePath(): string | null;
  now(): number;
  /** Opens a file in a tab. */
  openFile(path: string): Promise<void>;
  /** Shows an old version of a file in a read-only tab. */
  openVersion(version: FileVersion, content: string): void;
  /** Reads the Git status again. */
  refresh(): Promise<void>;
}

const EMPTY = "";

export class History {
  constructor(private readonly deps: HistoryDeps) {}

  /** The history of the active file, in the log view. */
  async fileHistory(given?: string): Promise<void> {
    const path = given ?? this.file("Show History");
    if (path !== null) await this.pathHistory(path, "file");
  }

  /** The history of a file or folder (an absolute path), in the log view. */
  async pathHistory(path: string, scope: "file" | "folder"): Promise<void> {
    await this.openLog({ title: `History: ${basename(path)}`, scope, path });
  }

  /** The repository's log, in its own view. */
  async repositoryLog(): Promise<void> {
    await this.openLog({ title: "Git Log", scope: "repository", path: null });
  }

  /** The log starting at a commit, as a click in the blame gutter asks. */
  async showCommitByHash(hash: string): Promise<void> {
    await this.openLog({
      title: `Git Log from ${shortHash(hash)}`,
      scope: "repository",
      path: null,
      rev: hash,
    });
  }

  /** The active file against its version on another branch. */
  async compareWithBranch(given?: string): Promise<void> {
    const root = this.root();
    const path = given ?? this.file("Compare with Branch");
    if (root === null || path === null) return;
    let branches;
    try {
      branches = orderBranches(await this.deps.backend.gitBranches(root));
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return;
    }
    const branch = await this.deps.picker.pick<string>({
      placeholder: `Compare ${basename(path)} with branch`,
      items: branches.map((b) => ({
        label: b.name,
        detail: b.current ? "current" : b.remote ? "remote" : "",
        value: b.name,
      })),
    });
    if (branch === null) return;
    const rel = await this.relative(path);
    if (rel !== null) await this.versionVsCurrent(root, branch, rel, path);
  }

  /** The active file against its version at any branch, tag or commit. */
  async compareWithRevision(): Promise<void> {
    const root = this.root();
    const path = this.file("Compare with Revision");
    if (root === null || path === null) return;
    const rev = await this.deps.picker.ask({
      placeholder: "Branch, tag or commit to compare with",
    });
    if (rev === null) return;
    const rel = await this.relative(path);
    if (rel !== null) await this.versionVsCurrent(root, rev, rel, path);
  }

  /** The files that differ between the current commit and `branch`, one at a time. */
  async compareBranchWithCurrent(branch: string): Promise<void> {
    const root = this.root();
    if (root === null) return;
    let changes: FileChange[];
    try {
      changes = await this.deps.backend.gitDiffNames(root, "HEAD", branch);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return;
    }
    if (changes.length === 0) {
      void this.deps.dialogs.showInfo(`"${branch}" has no differences from the current commit.`);
      return;
    }
    for (;;) {
      const change = await this.pickChange(changes, `Files that differ from ${branch}`);
      if (change === null) return;
      // Left is the current commit, right the other branch.
      await this.showBetween(
        root,
        "HEAD",
        change.oldPath ?? change.path,
        branch,
        change.path,
        change,
      );
    }
  }

  // ----------------------------------------------------------- internals --

  private async openLog(options: LogOptions): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const session = new GitLog(
      {
        backend: this.deps.backend,
        dialogs: this.deps.dialogs,
        picker: this.deps.picker,
        clipboard: this.deps.clipboard,
        root,
        now: () => this.deps.now(),
        actions: {
          showChange: (commit, change) => this.showChange(root, commit, change.path, change),
          compareWithLocal: (commit, change) =>
            this.versionVsCurrent(root, commit.hash, change.path, joinPath(root, change.path)),
          openVersion: (commit, path) => this.openVersion(root, commit.hash, path),
          openLocal: (path) => this.deps.openFile(joinPath(root, path)),
          showHistory: (path) => this.pathHistory(joinPath(root, path), "file"),
          refresh: () => this.deps.refresh(),
        },
      },
      options,
    );
    await this.deps.compare.showLog(session);
  }

  /** `path` as of the commit `rev`, in a read-only tab. */
  private async openVersion(root: string, rev: string, path: string): Promise<void> {
    try {
      const text = await this.deps.backend.gitShowFile(root, rev, path);
      if (text === null) {
        void this.deps.dialogs.showInfo(`${basename(path)} does not exist at ${shortRev(rev)}.`);
        return;
      }
      this.deps.openVersion({ root, rev, path }, text);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  private pickChange(changes: FileChange[], placeholder: string): Promise<FileChange | null> {
    return this.deps.picker.pick<FileChange>({
      placeholder,
      items: changes.map((change) => ({
        label: changeLabel(change),
        detail: changeStatusName(change),
        value: change,
      })),
    });
  }

  /** What `commit` did to `path`: its first parent's version against its own. */
  private async showChange(
    root: string,
    commit: GitCommit,
    path: string,
    known?: FileChange,
  ): Promise<void> {
    let change = known;
    if (change === undefined) {
      try {
        change = (await this.deps.backend.gitCommitChanges(root, commit.hash)).find(
          (candidate) => candidate.path === path,
        );
      } catch (error) {
        void this.deps.dialogs.showError(errorMessage(error));
        return;
      }
    }
    const parent = commit.parents[0];
    await this.showBetween(
      root,
      parent ?? null,
      change?.oldPath ?? path,
      commit.hash,
      path,
      change,
    );
  }

  /** Shows `path` at two revisions; `from` is `null` before the first commit. */
  private async showBetween(
    root: string,
    from: string | null,
    fromPath: string,
    to: string,
    toPath: string,
    change?: FileChange,
  ): Promise<void> {
    try {
      const before =
        from === null ? null : await this.deps.backend.gitShowFile(root, from, fromPath);
      const after = await this.deps.backend.gitShowFile(root, to, toPath);
      const label = (rev: string | null, text: string | null, path: string) =>
        rev === null || text === null
          ? `${basename(path)} (${change?.status === "D" ? "deleted" : "did not exist"})`
          : `${basename(path)} @ ${rev === "HEAD" ? "HEAD" : shortRev(rev)}`;
      await this.deps.compare.versions({
        fileName: basename(toPath),
        left: { title: label(from, before, fromPath), text: before ?? EMPTY },
        right: { title: label(to, after, toPath), text: after ?? EMPTY },
      });
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  /** `path` at `rev` against the file in the working tree, which can be edited. */
  private async versionVsCurrent(
    root: string,
    rev: string,
    relativePath: string,
    absolutePath: string,
  ): Promise<void> {
    try {
      const text = await this.deps.backend.gitShowFile(root, rev, relativePath);
      if (text === null) {
        void this.deps.dialogs.showInfo(
          `${basename(relativePath)} does not exist at ${shortRev(rev)}.`,
        );
        return;
      }
      await this.deps.compare.versions({
        fileName: basename(absolutePath),
        left: { title: `${basename(relativePath)} @ ${shortRev(rev)}`, text },
        right: { path: absolutePath },
      });
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  private async relative(path: string): Promise<string | null> {
    try {
      return await this.deps.backend.gitRelativePath(path);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return null;
    }
  }

  private root(): string | null {
    const status = this.deps.status();
    if (status === null) {
      void this.deps.dialogs.showInfo("This folder is not a Git repository.");
      return null;
    }
    return status.root;
  }

  private file(command: string): string | null {
    const path = this.deps.activePath();
    if (path === null) {
      void this.deps.dialogs.showInfo(`${command} needs a saved file in the active tab.`);
    }
    return path;
  }
}

/** A hash shortened; a branch or tag left as it is. */
function shortRev(rev: string): string {
  return /^[0-9a-f]{40}$/.test(rev) ? shortHash(rev) : rev;
}
