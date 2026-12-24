// The Git log view's controller: which commits are listed, which is selected
// and its files, the filters, and the menus. It serves both the repository
// log and the history of one file or folder; `ui/logview.ts` draws it.

import { type GraphRow, layoutGraph, linearParents } from "./core/loggraph";
import { isUnder } from "./core/repopath";
import { basename, dirname, errorMessage } from "./core/text";
import {
  branchNameProblem,
  changeStatusName,
  describeRefs,
  relativeTime,
  type RefLabel,
  shortHash,
} from "./core/githistory";
import type { FileChange, GitCommit, LogQuery } from "./core/types";
import type { Backend, Clipboard, Dialogs, MenuItem } from "./ports";
import type { PickerPort } from "./workspace";

export type LogScope = "repository" | "file" | "folder";

export interface LogOptions {
  title: string;
  scope: LogScope;
  /** The file or folder whose history this is (an absolute path); `null` for the repository. */
  path: string | null;
  /** Start from this revision instead of the current branch. */
  rev?: string;
}

/** What opening a diff or a file needs from the rest of the app. */
export interface LogActions {
  /** A commit's change to one file, against its first parent. */
  showChange(commit: GitCommit, change: FileChange): Promise<void>;
  /** The file as of a commit against the working tree. */
  compareWithLocal(commit: GitCommit, change: FileChange): Promise<void>;
  /** Opens the working-tree file in a tab (root-relative path). */
  /** Opens `path` as of `commit` in a read-only tab. */
  openVersion(commit: GitCommit, path: string): Promise<void>;
  openLocal(path: string): Promise<void>;
  /** Shows the history of a file (root-relative path), over this view. */
  showHistory(path: string): Promise<void>;
  /** Reads the Git status again, after something here changed the repository. */
  refresh(): Promise<void>;
}

export interface LogRow {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  /** "3 days ago". */
  age: string;
  /** The exact time, for a tooltip. */
  when: string;
  refs: RefLabel[];
  /** The branch tracks on this row; `null` when they cannot be drawn (filtered by text or author). */
  graph: GraphRow;
}

export interface LogFileRow {
  path: string;
  name: string;
  dir: string;
  change: FileChange;
  status: string;
  /** The file this history is about. */
  focused: boolean;
}

export interface LogDetails {
  hash: string;
  subject: string;
  body: string;
  author: string;
  email: string;
  when: string;
  parents: string[];
  refs: RefLabel[];
  /** `null` while loading. */
  files: LogFileRow[] | null;
}

export interface LogFilter {
  text: string;
  author: string;
  /** `HEAD` (the current branch), a branch or revision, or `null` for all branches. */
  branch: string | null;
}

export interface LogModel {
  title: string;
  scope: LogScope;
  rows: LogRow[];
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  /** A short confirmation, such as "Copied", until the next action. */
  notice: string | null;
  selected: string | null;
  details: LogDetails | null;
  filter: LogFilter;
  /** For the branch selector. */
  branches: string[];
}

/** What the view needs from the controller. */
export interface LogSession {
  readonly model: LogModel;
  /** Loads the first page; call once before showing. */
  start(): Promise<void>;
  /** Calls `listener` after every change; returns the call that stops it. */
  onChange(listener: () => void): () => void;
  select(hash: string): Promise<void>;
  loadMore(): Promise<void>;
  setFilter(filter: Partial<LogFilter>): Promise<void>;
  /**
   * Double-click or Enter on a commit: the change to the file a history is
   * about, or the commit's only file. `false` if there was no one file to
   * show, so the view can move to the file list instead.
   */
  open(hash: string): Promise<boolean>;
  openFile(hash: string, path: string): Promise<void>;
  commitMenu(hash: string): MenuItem[];
  fileMenu(hash: string, path: string): MenuItem[];
}

export interface GitLogDeps {
  backend: Pick<
    Backend,
    "gitLog" | "gitCommitChanges" | "gitBranches" | "gitRelativePath" | "gitCreateBranch"
  >;
  dialogs: Pick<Dialogs, "showError" | "showInfo">;
  picker: Pick<PickerPort, "ask">;
  clipboard: Pick<Clipboard, "writeText">;
  actions: LogActions;
  root: string;
  now(): number;
}

const PAGE = 100;

export class GitLog implements LogSession {
  readonly model: LogModel;
  private readonly commits: GitCommit[] = [];
  private readonly listeners = new Set<() => void>();
  private remotes = new Set<string>();
  /** The path of the file or folder, relative to the repository's root. */
  private relative: string | null = null;
  /** Bumped by every reload, so a slow answer for an old filter is dropped. */
  private generation = 0;
  private detailsFor: string | null = null;

  constructor(
    private readonly deps: GitLogDeps,
    private readonly options: LogOptions,
  ) {
    this.model = {
      title: options.title,
      scope: options.scope,
      rows: [],
      hasMore: false,
      loading: false,
      error: null,
      notice: null,
      selected: null,
      details: null,
      filter: { text: "", author: "", branch: options.rev ?? "HEAD" },
      branches: [],
    };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    const { path } = this.options;
    if (path !== null) {
      try {
        this.relative = await this.deps.backend.gitRelativePath(path);
      } catch (error) {
        this.model.error = errorMessage(error);
        this.changed();
        return;
      }
    }
    // The branch list fills the selector and tells remote branches from local ones.
    void this.deps.backend
      .gitBranches(this.deps.root)
      .then((branches) => {
        this.remotes = new Set(branches.filter((b) => b.remote).map((b) => b.name));
        this.model.branches = branches.map((b) => b.name);
        this.rebuildRows();
        this.changed();
      })
      .catch(() => undefined);
    await this.reload();
    const first = this.commits[0];
    if (first) await this.select(first.hash);
  }

  async setFilter(filter: Partial<LogFilter>): Promise<void> {
    Object.assign(this.model.filter, filter);
    await this.reload();
    const keep = this.commits.find((commit) => commit.hash === this.model.selected);
    const next = keep ?? this.commits[0];
    if (next) await this.select(next.hash);
    else this.clearSelection();
  }

  async loadMore(): Promise<void> {
    if (this.model.loading || !this.model.hasMore) return;
    await this.fetchPage(this.commits.length, this.generation);
  }

  async select(hash: string): Promise<void> {
    const commit = this.commits.find((candidate) => candidate.hash === hash);
    if (!commit) return;
    this.model.selected = hash;
    this.model.notice = null;
    this.detailsFor = hash;
    this.model.details = {
      hash,
      subject: commit.subject,
      body: commit.body,
      author: commit.author,
      email: commit.email,
      when: new Date(commit.date * 1000).toLocaleString(),
      parents: commit.parents.map(shortHash),
      refs: describeRefs(commit.refs, this.remotes),
      files: null,
    };
    this.changed();
    try {
      const changes = await this.deps.backend.gitCommitChanges(this.deps.root, hash);
      const details = this.detailsOf(hash);
      if (details) details.files = changes.map((change) => this.fileRow(commit, change));
    } catch (error) {
      const details = this.detailsOf(hash);
      if (!details) return;
      details.files = [];
      this.model.error = errorMessage(error);
    }
    this.changed();
  }

  async open(hash: string): Promise<boolean> {
    const commit = this.find(hash);
    if (!commit) return false;
    if (this.model.details?.hash !== hash || this.model.details.files === null) {
      await this.select(hash);
    }
    const files = this.model.details?.files ?? [];
    const file =
      this.options.scope === "file"
        ? this.focusedFile()
        : files.length === 1
          ? files[0]
          : undefined;
    if (!file) return false;
    await this.deps.actions.showChange(commit, file.change);
    return true;
  }

  async openFile(hash: string, path: string): Promise<void> {
    const commit = this.find(hash);
    const change = this.model.details?.files?.find((file) => file.path === path)?.change;
    if (commit && change) await this.deps.actions.showChange(commit, change);
  }

  commitMenu(hash: string): MenuItem[] {
    const commit = this.find(hash);
    if (!commit) return [];
    const items: MenuItem[] = [];
    const focused = this.model.details?.hash === hash ? this.focusedFile() : undefined;
    if (this.options.scope === "file") {
      items.push({
        label: "Show Changes",
        enabled: focused !== undefined,
        action: () => void this.open(hash),
      });
      items.push({
        label: "Compare with Local",
        enabled: focused !== undefined && focused.change.status !== "D",
        action: () => focused && void this.deps.actions.compareWithLocal(commit, focused.change),
      });
      items.push({ separator: true });
    }
    items.push(
      { label: "Copy Hash", action: () => void this.copy(commit.hash, "hash") },
      {
        label: "Copy Message",
        action: () =>
          void this.copy(
            commit.body ? `${commit.subject}\n\n${commit.body}` : commit.subject,
            "message",
          ),
      },
      { separator: true },
      { label: "New Branch from Here…", action: () => void this.newBranch(commit) },
    );
    return items;
  }

  fileMenu(hash: string, path: string): MenuItem[] {
    const commit = this.find(hash);
    const row = this.model.details?.files?.find((file) => file.path === path);
    if (!commit || !row) return [];
    const exists = row.change.status !== "D";
    return [
      { label: "Show Diff", action: () => void this.deps.actions.showChange(commit, row.change) },
      {
        label: "Compare with Local",
        enabled: exists,
        action: () => void this.deps.actions.compareWithLocal(commit, row.change),
      },
      { separator: true },
      {
        label: "Open This Version",
        enabled: exists,
        action: () => void this.deps.actions.openVersion(commit, row.path),
      },
      {
        label: "Open Local File",
        enabled: exists,
        action: () => void this.deps.actions.openLocal(row.path),
      },
      {
        label: "Show History for File",
        action: () => void this.deps.actions.showHistory(row.path),
      },
      { separator: true },
      { label: "Copy Path", action: () => void this.copy(row.path, "path") },
    ];
  }

  // ----------------------------------------------------------- internals --

  /** The details shown, if they are still for `hash` (the selection may have moved on). */
  private detailsOf(hash: string): LogDetails | null {
    return this.detailsFor === hash ? this.model.details : null;
  }

  private find(hash: string): GitCommit | undefined {
    return this.commits.find((commit) => commit.hash === hash);
  }

  private focusedFile(): LogFileRow | undefined {
    return this.model.details?.files?.find((file) => file.focused);
  }

  private async reload(): Promise<void> {
    this.generation++;
    this.commits.length = 0;
    this.model.rows = [];
    this.model.hasMore = false;
    this.model.error = null;
    this.model.notice = null;
    await this.fetchPage(0, this.generation);
  }

  private async fetchPage(skip: number, generation: number): Promise<void> {
    const { filter } = this.model;
    const query: LogQuery = { skip, limit: PAGE };
    if (this.options.path !== null) query.path = this.options.path;
    if (filter.text.trim() !== "") query.text = filter.text.trim();
    if (filter.author.trim() !== "") query.author = filter.author.trim();
    if (filter.branch === null) query.all = true;
    else if (filter.branch !== "HEAD") query.rev = filter.branch;
    this.model.loading = true;
    this.changed();
    try {
      const page = await this.deps.backend.gitLog(this.deps.root, query);
      if (generation !== this.generation) return;
      this.commits.push(...page);
      this.model.hasMore = page.length === PAGE;
      this.rebuildRows();
    } catch (error) {
      if (generation !== this.generation) return;
      this.model.error = errorMessage(error);
    } finally {
      if (generation === this.generation) {
        this.model.loading = false;
        this.changed();
      }
    }
  }

  private rebuildRows(): void {
    const now = this.deps.now();
    const graph = this.graph();
    this.model.rows = this.commits.map((commit, index) => ({
      hash: commit.hash,
      shortHash: shortHash(commit.hash),
      subject: commit.subject || "(no message)",
      author: commit.author,
      age: relativeTime(commit.date, now),
      when: new Date(commit.date * 1000).toLocaleString(),
      refs: describeRefs(commit.refs, this.remotes),
      graph: graph[index] as GraphRow,
    }));
  }

  /**
   * The branch tracks of the commits loaded. A file's history is followed
   * across renames as one line; elsewhere the parents tell (under a filter,
   * each commit's nearest ancestors that pass it).
   */
  private graph(): GraphRow[] {
    return layoutGraph(this.options.scope === "file" ? linearParents(this.commits) : this.commits);
  }

  private fileRow(commit: GitCommit, change: FileChange): LogFileRow {
    const focusPath = commit.path ?? this.relative;
    return {
      path: change.path,
      name: basename(change.path),
      dir: dirname(change.path),
      change,
      status: changeStatusName(change),
      focused:
        this.options.scope === "file"
          ? change.path === focusPath
          : this.options.scope === "folder" && this.relative !== null
            ? isUnder(change.path, this.relative)
            : false,
    };
  }

  private clearSelection(): void {
    this.model.selected = null;
    this.model.details = null;
    this.detailsFor = null;
    this.changed();
  }

  private async copy(text: string, what: string): Promise<void> {
    try {
      await this.deps.clipboard.writeText(text);
      this.model.notice = `Copied the ${what}`;
      this.changed();
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  private async newBranch(commit: GitCommit): Promise<void> {
    const name = await this.deps.picker.ask({
      placeholder: `New branch name, from ${shortHash(commit.hash)}`,
    });
    if (name === null) return;
    const problem = branchNameProblem(name);
    if (problem !== null) {
      void this.deps.dialogs.showError(problem);
      return;
    }
    try {
      await this.deps.backend.gitCreateBranch(this.deps.root, name, commit.hash);
      await this.deps.actions.refresh();
      void this.deps.dialogs.showInfo(`Switched to the new branch "${name}".`);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
