// Comparing and merging: works out what to compare, shows it in the diff or
// merge view, and applies the outcome to the tab (or, for `git mergetool`,
// to the merged file).

import type { App, OpenTab } from "./app";
import { parseConflicts } from "./core/conflicts";
import { basename, detectLineEnding, errorMessage, normalizeNewlines } from "./core/text";
import type { ExternalRequest } from "./core/types";
import type { Backend, Clipboard, Dialogs, EditorPort } from "./ports";

export interface DiffSide {
  title: string;
  text: string;
  editable: boolean;
}

export interface DiffRequest {
  title: string;
  /** Picks syntax highlighting. */
  fileName: string | null;
  left: DiffSide;
  right: DiffSide;
}

/** Both sides as they were when the diff view closed. */
export interface DiffResult {
  left: string;
  right: string;
}

export interface MergeRequest {
  title: string;
  fileName: string | null;
  local: { title: string; text: string };
  base: string;
  remote: { title: string; text: string };
}

export interface MergeOutcome {
  /** False when the merge was cancelled. */
  applied: boolean;
  text: string;
}

export interface CompareViewPort {
  /** Whether a diff or merge is already showing in this window. */
  readonly isOpen: boolean;
  showDiff(request: DiffRequest): Promise<DiffResult>;
  showMerge(request: MergeRequest): Promise<MergeOutcome>;
}

export interface CompareDeps {
  app: App;
  editor: Pick<EditorPort, "getText" | "editText">;
  backend: Pick<
    Backend,
    "readFile" | "writeFile" | "gitHeadVersion" | "finishExternalRequest" | "closeWindow"
  >;
  dialogs: Pick<Dialogs, "pickFile" | "showError" | "showInfo">;
  clipboard: Clipboard;
  view: CompareViewPort;
}

export class Compare {
  constructor(private readonly deps: CompareDeps) {}

  /** Your unsaved changes: the file on disk against the tab. */
  async withSaved(): Promise<void> {
    const tab = this.fileTab("Compare with Saved");
    if (!tab?.path) return;
    const saved = await this.read(tab.path);
    if (saved === null) return;
    await this.diffWithTab(tab, { title: `${tab.title} (saved)`, text: saved }, "left");
  }

  /** The tab against its version in the last Git commit. */
  async withLastCommit(): Promise<void> {
    const tab = this.fileTab("Compare with Last Commit");
    if (!tab?.path) return;
    let committed: string;
    try {
      committed = await this.deps.backend.gitHeadVersion(tab.path);
    } catch (error) {
      this.report(error);
      return;
    }
    await this.diffWithTab(tab, { title: `${tab.title} (last commit)`, text: committed }, "left");
  }

  async withClipboard(): Promise<void> {
    const tab = this.anyTab();
    if (!tab) return;
    let text: string;
    try {
      text = await this.deps.clipboard.readText();
    } catch (error) {
      this.report(error);
      return;
    }
    await this.diffWithTab(tab, { title: "Clipboard", text }, "right");
  }

  async withFile(): Promise<void> {
    const tab = this.anyTab();
    if (!tab) return;
    const path = await this.deps.dialogs.pickFile();
    if (path === null) return;
    const text = await this.read(path);
    if (text === null) return;
    await this.diffWithTab(tab, { title: basename(path), text }, "right");
  }

  /** Opens the three-way merge for a file with Git conflict markers. */
  async resolveConflicts(): Promise<void> {
    const tab = this.anyTab();
    if (!tab) return;
    const conflicted = parseConflicts(this.deps.editor.getText(tab.id));
    if (conflicted === null) {
      void this.deps.dialogs.showInfo(`"${tab.title}" has no Git conflict markers.`);
      return;
    }
    const outcome = await this.deps.view.showMerge({
      title: `Resolve conflicts in ${tab.title}`,
      fileName: tab.path === null ? null : basename(tab.path),
      local: { title: conflicted.localLabel || "Yours", text: conflicted.local },
      base: conflicted.base,
      remote: { title: conflicted.remoteLabel || "Theirs", text: conflicted.remote },
    });
    if (outcome.applied) this.deps.editor.editText(tab.id, outcome.text);
  }

  /** A diff or merge from `jot diff`/`jot merge`; closes the window when done. */
  async handleExternal(request: ExternalRequest): Promise<void> {
    let ok = false;
    try {
      ok =
        request.kind === "diff"
          ? await this.externalDiff(request)
          : await this.externalMerge(request);
    } catch (error) {
      this.report(error);
    }
    await this.deps.backend.finishExternalRequest(request.id, ok);
    await this.deps.backend.closeWindow();
  }

  private async externalDiff(
    request: Extract<ExternalRequest, { kind: "diff" }>,
  ): Promise<boolean> {
    const [left, right] = await Promise.all([
      this.readOrEmpty(request.left),
      this.readOrEmpty(request.right),
    ]);
    await this.deps.view.showDiff({
      title: `${basename(request.left)} ↔ ${basename(request.right)}`,
      fileName: basename(request.right),
      left: { title: request.left, text: left, editable: false },
      right: { title: request.right, text: right, editable: false },
    });
    return true;
  }

  private async externalMerge(
    request: Extract<ExternalRequest, { kind: "merge" }>,
  ): Promise<boolean> {
    const [local, base, remote] = await Promise.all([
      this.readOrEmpty(request.local),
      this.readOrEmpty(request.base),
      this.readOrEmpty(request.remote),
    ]);
    const name = basename(request.merged);
    const outcome = await this.deps.view.showMerge({
      title: `Merge ${name}`,
      fileName: name,
      local: { title: "Yours (local)", text: normalizeNewlines(local) },
      base: normalizeNewlines(base),
      remote: { title: "Theirs (remote)", text: normalizeNewlines(remote) },
    });
    if (!outcome.applied) return false;
    // Keep Windows line endings if the file used them.
    const text =
      detectLineEnding(local) === "\r\n" ? outcome.text.replace(/\n/g, "\r\n") : outcome.text;
    await this.deps.backend.writeFile(request.merged, text);
    return true;
  }

  /**
   * Shows `other` against the tab's current text, the tab being the
   * editable side; edits made in the diff view go back into the tab.
   */
  private async diffWithTab(
    tab: OpenTab,
    other: { title: string; text: string },
    otherSide: "left" | "right",
  ): Promise<void> {
    if (this.deps.view.isOpen) return;
    const current = normalizeNewlines(this.deps.editor.getText(tab.id));
    const mine: DiffSide = { title: `${tab.title} (current)`, text: current, editable: true };
    const theirs: DiffSide = {
      title: other.title,
      text: normalizeNewlines(other.text),
      editable: false,
    };
    const result = await this.deps.view.showDiff({
      title: `${other.title} ↔ ${mine.title}`,
      fileName: tab.path === null ? null : basename(tab.path),
      left: otherSide === "left" ? theirs : mine,
      right: otherSide === "left" ? mine : theirs,
    });
    const edited = otherSide === "left" ? result.right : result.left;
    if (edited !== current) this.deps.editor.editText(tab.id, edited);
  }

  private anyTab(): OpenTab | null {
    if (this.deps.view.isOpen) return null;
    return this.deps.app.activeTab;
  }

  /** The active tab if it has a file; otherwise explains why `what` needs one. */
  private fileTab(what: string): OpenTab | null {
    const tab = this.anyTab();
    if (tab && tab.path === null) {
      void this.deps.dialogs.showInfo(
        `${what} needs a saved file; "${tab.title}" has never been saved.`,
      );
      return null;
    }
    return tab;
  }

  private async read(path: string): Promise<string | null> {
    try {
      return (await this.deps.backend.readFile(path)).content;
    } catch (error) {
      this.report(error);
      return null;
    }
  }

  /** Git passes an empty or missing file for an added or deleted side. */
  private async readOrEmpty(path: string): Promise<string> {
    try {
      return (await this.deps.backend.readFile(path)).content;
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "kind" in error &&
        error.kind === "notFound"
      ) {
        return "";
      }
      throw error;
    }
  }

  private report(error: unknown): void {
    void this.deps.dialogs.showError(errorMessage(error));
  }
}
