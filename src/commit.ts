// The commit panel's controller: which files are listed and chosen, the
// message, and what the panel's buttons do. The DOM is in `ui/commitview.ts`.

import type { App } from "./app";
import type { Compare } from "./compare";
import { ChangeList, type ChangeRow, GROUP_TITLES, type Group, readiness } from "./core/changelist";
import { errorMessage, joinPath } from "./core/text";
import type { GitStatus } from "./core/types";
import type { Backend, Dialogs, Drafts } from "./ports";

export interface CommitGroupModel {
  group: Group;
  title: string;
  rows: ChangeRow[];
  selection: "all" | "some" | "none";
}

/** Everything the panel shows. */
export interface CommitModel {
  /** Whether the folder is a repository at all. */
  available: boolean;
  /** Changed files, for the badge on the activity bar. */
  count: number;
  groups: CommitGroupModel[];
  message: string;
  amend: boolean;
  merging: boolean;
  busy: boolean;
  canCommit: boolean;
  /** What is missing for a commit, or `null`. */
  hint: string | null;
  /** Why the last commit failed (a hook's output, say), or `null`. */
  error: string | null;
}

export interface CommitViewPort {
  render(model: CommitModel): void;
}

export interface CommitDeps {
  backend: Pick<Backend, "gitCommit" | "gitRollback" | "gitStage" | "gitHeadMessage">;
  dialogs: Pick<Dialogs, "confirm" | "showError" | "showInfo">;
  app: Pick<App, "openPath" | "checkDisk" | "hasUnsavedChanges">;
  compare: Pick<Compare, "fileWithLastCommit" | "resolveFile">;
  drafts: Drafts;
  /** Reads the Git status again. */
  refresh(): Promise<void>;
  view: CommitViewPort;
}

export class Commit {
  private readonly list = new ChangeList();
  private root: string | null = null;
  private merging = false;
  private message = "";
  private amend = false;
  /** The message loaded for an amend, so it can be taken away again. */
  private loadedMessage: string | null = null;
  private busy = false;
  private error: string | null = null;

  constructor(private readonly deps: CommitDeps) {}

  /** A new Git status arrived (`null`: not a repository). */
  setStatus(status: GitStatus | null): void {
    if (status === null) {
      this.root = null;
      this.list.update([]);
      this.render();
      return;
    }
    if (status.root !== this.root) {
      this.root = status.root;
      this.message = this.deps.drafts.load(status.root);
      this.amend = false;
      this.loadedMessage = null;
      this.error = null;
    }
    this.merging = status.merging;
    this.list.update(status.files);
    this.render();
  }

  setMessage(message: string): void {
    this.message = message;
    if (this.root !== null) this.deps.drafts.save(this.root, message);
    this.render();
  }

  async setAmend(amend: boolean): Promise<void> {
    this.amend = amend;
    if (amend && this.message.trim() === "" && this.root !== null) {
      try {
        const last = await this.deps.backend.gitHeadMessage(this.root);
        this.loadedMessage = last;
        if (last !== null && this.amend && this.message.trim() === "") this.message = last;
      } catch (error) {
        this.error = errorMessage(error);
      }
    } else if (!amend && this.loadedMessage !== null && this.message === this.loadedMessage) {
      // Taking back an amend takes back the message it brought along.
      this.message = this.root === null ? "" : this.deps.drafts.load(this.root);
      this.loadedMessage = null;
    }
    this.render();
  }

  toggle(path: string): void {
    this.list.toggle(path);
    this.render();
  }

  toggleGroup(group: Group): void {
    this.list.setGroup(group, this.list.selection(group) !== "all");
    this.render();
  }

  async commit(): Promise<void> {
    if (this.root === null || this.busy || !this.readiness().ready) return;
    this.busy = true;
    this.error = null;
    this.render();
    try {
      await this.deps.backend.gitCommit(this.root, {
        message: this.message,
        paths: this.list.commitPaths,
        amend: this.amend,
      });
      this.message = "";
      this.amend = false;
      this.loadedMessage = null;
      this.deps.drafts.save(this.root, "");
    } catch (error) {
      // Typically a hook's output; the message stays so nothing typed is lost.
      this.error = errorMessage(error);
    } finally {
      this.busy = false;
    }
    this.render();
    await this.deps.refresh();
  }

  /** Ticks only the files at or under `paths` (root-relative), for "Commit File…". */
  focusOn(paths: string[]): void {
    this.list.only(paths);
    this.render();
  }

  /** Rolls back the changes at or under `paths` (root-relative). */
  async rollbackUnder(paths: string[]): Promise<void> {
    const rows = this.list.changesUnder(paths);
    if (rows.length === 0) {
      void this.deps.dialogs.showInfo("There are no changes to roll back there.");
      return;
    }
    await this.rollback(rows.map((row) => row.path));
  }

  /** Adds files (or everything under folders) to Git: they become tracked. */
  async add(paths: string[]): Promise<void> {
    if (this.root === null) return;
    try {
      await this.deps.backend.gitStage(this.root, paths);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
    await this.deps.refresh();
  }

  /** Throws away the changes to the given files, after asking. */
  async rollback(paths: string[]): Promise<void> {
    const root = this.root;
    const rows = this.list.all.filter((row) => paths.includes(row.path) && row.group === "changes");
    if (root === null || rows.length === 0) return;

    const unsaved = rows.filter((row) => this.deps.app.hasUnsavedChanges(joinPath(root, row.path)));
    if (unsaved.length > 0) {
      void this.deps.dialogs.showInfo(
        `${unsaved.map((row) => `"${row.name}"`).join(", ")} ${unsaved.length === 1 ? "has" : "have"} unsaved changes in ${unsaved.length === 1 ? "a tab" : "tabs"}. Save or close ${unsaved.length === 1 ? "it" : "them"} first.`,
      );
      return;
    }
    const what = rows.length === 1 ? `"${rows[0]?.name ?? ""}"` : `${rows.length} files`;
    if (
      !(await this.deps.dialogs.confirm(
        `Roll back all changes to ${what}? This cannot be undone.`,
        "Roll Back",
      ))
    ) {
      return;
    }
    try {
      await this.deps.backend.gitRollback(
        root,
        rows.flatMap((row) =>
          row.renamedFrom === null ? [row.path] : [row.path, row.renamedFrom],
        ),
      );
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
    await this.deps.refresh();
    // Open tabs show the restored text.
    await this.deps.app.checkDisk();
  }

  async open(path: string): Promise<void> {
    if (this.root !== null) await this.deps.app.openPath(joinPath(this.root, path));
  }

  async showDiff(path: string): Promise<void> {
    if (this.root !== null) await this.deps.compare.fileWithLastCommit(joinPath(this.root, path));
  }

  /** Resolves a conflicted file in the merge view; applying marks it resolved. */
  async resolve(path: string): Promise<void> {
    if (this.root === null) return;
    if (await this.deps.compare.resolveFile(joinPath(this.root, path)))
      await this.markResolved(path);
  }

  async markResolved(path: string): Promise<void> {
    if (this.root === null) return;
    try {
      await this.deps.backend.gitStage(this.root, [path]);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
    }
    await this.deps.refresh();
  }

  private readiness() {
    return readiness({
      message: this.message,
      amend: this.amend,
      merging: this.merging,
      conflicts: this.list.conflicts,
      included: this.list.included.length,
    });
  }

  private render(): void {
    const { ready, hint } = this.readiness();
    this.deps.view.render({
      available: this.root !== null,
      count: this.list.all.length,
      groups: this.list.groups.map(({ group, rows }) => ({
        group,
        title: GROUP_TITLES[group],
        rows,
        selection: this.list.selection(group),
      })),
      message: this.message,
      amend: this.amend,
      merging: this.merging,
      busy: this.busy,
      canCommit: ready && !this.busy,
      hint,
      error: this.error,
    });
  }
}
