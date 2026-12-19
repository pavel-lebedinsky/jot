// Comparing and merging: works out what to compare, shows it in the diff or
// merge view, and applies the outcome to the tab (or, for `git mergetool`,
// to the merged file).

import type { App, OpenTab } from "./app";
import { parseConflicts } from "./core/conflicts";
import { shortNames } from "./core/dircompare";
import { basename, detectLineEnding, errorMessage, joinPath, normalizeNewlines } from "./core/text";
import type { ComparedFile, ExternalRequest, FolderComparison } from "./core/types";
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

/** Three files side by side, each compared with the middle one. */
export interface Diff3Request {
  title: string;
  fileName: string | null;
  panes: [DiffSide, DiffSide, DiffSide];
}

/** The three texts as they were when the view closed. */
export type Diff3Result = [string, string, string];

export interface FolderRequest {
  title: string;
  /** Short, distinct names of the folders, for column headings. */
  names: string[];
  comparison: FolderComparison;
  /** Shows the files at `file.path` under each folder. */
  open(file: ComparedFile): Promise<void>;
  /** Compares the folders again, e.g. after files were edited. */
  recompare(): Promise<FolderComparison | null>;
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
  showDiff3(request: Diff3Request): Promise<Diff3Result>;
  /** Lists the files of compared folders until the user closes the list. */
  showFolders(request: FolderRequest): Promise<void>;
  showMerge(request: MergeRequest): Promise<MergeOutcome>;
}

export interface CompareDeps {
  app: App;
  editor: Pick<EditorPort, "getText" | "editText" | "getSelection" | "replaceRange">;
  backend: Pick<
    Backend,
    | "readFile"
    | "writeFile"
    | "gitHeadVersion"
    | "compareFolders"
    | "finishExternalRequest"
    | "closeWindow"
  >;
  dialogs: Pick<Dialogs, "pickFile" | "showError" | "showInfo">;
  clipboard: Clipboard;
  view: CompareViewPort;
}

/** One side of a comparison of files. */
interface Source {
  /** `null` for a file missing from a compared folder. */
  path: string | null;
  title: string;
  text: string;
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

  /**
   * The clipboard against the tab, or against just the selected text if
   * there is a selection; edits to it go back into the tab.
   */
  async withClipboard(): Promise<void> {
    const tab = this.anyTab();
    if (!tab) return;
    const text = await this.clipboardText();
    if (text === null) return;
    const selection = this.deps.editor.getSelection(tab.id);
    if (selection === null) {
      await this.diffWithTab(tab, { title: "Clipboard", text }, "right");
      return;
    }
    const result = await this.deps.view.showDiff({
      title: `Selection in ${tab.title} ↔ Clipboard`,
      fileName: tab.path === null ? null : basename(tab.path),
      left: { title: `${tab.title} (selection)`, text: selection.text, editable: true },
      right: { title: "Clipboard", text: normalizeNewlines(text), editable: false },
    });
    if (result.left !== selection.text) {
      this.deps.editor.replaceRange(tab.id, selection.from, selection.to, result.left);
    }
  }

  /** A file (open in a tab or not) against the clipboard. */
  async fileWithClipboard(path: string): Promise<void> {
    if (this.deps.view.isOpen) return;
    const source = await this.source(path);
    if (source === null) return;
    const text = await this.clipboardText();
    if (text === null) return;
    const result = await this.deps.view.showDiff({
      title: `${source.title} ↔ Clipboard`,
      fileName: basename(path),
      left: { title: source.title, text: source.text, editable: true },
      right: { title: "Clipboard", text: normalizeNewlines(text), editable: false },
    });
    if (result.left !== source.text) await this.applyEdit(path, result.left);
  }

  /** A file against the active tab, which can be edited. */
  async fileWithActiveTab(path: string): Promise<void> {
    const tab = this.anyTab();
    if (!tab) return;
    if (tab.path === path) {
      void this.deps.dialogs.showInfo(`"${tab.title}" is the active tab.`);
      return;
    }
    const source = await this.source(path);
    if (source === null) return;
    await this.diffWithTab(tab, source, "left");
  }

  /** Two files side by side, or three with the middle one as the reference. */
  async files(paths: string[]): Promise<void> {
    if (this.deps.view.isOpen) return;
    const sources: Source[] = [];
    for (const path of paths) {
      const source = await this.source(path);
      if (source === null) return;
      sources.push(source);
    }
    await this.compareSources(sources);
  }

  /** Lists which files differ between two or three folders. */
  async folders(roots: string[]): Promise<void> {
    if (this.deps.view.isOpen) return;
    const comparison = await this.compareFolders(roots);
    if (comparison === null) return;
    const names = shortNames(roots);
    await this.deps.view.showFolders({
      title: names.join(" ↔ "),
      names,
      comparison,
      open: async (file) => {
        const sources = await this.folderSources(roots, names, file);
        if (sources !== null) await this.compareSources(sources);
      },
      recompare: () => this.compareFolders(roots),
    });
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

  /** Shows two or three files; edits go back to their tabs, opening tabs as needed. */
  private async compareSources(sources: Source[]): Promise<void> {
    const [first, second, third] = sources;
    if (!first || !second) return;
    const side = (source: Source): DiffSide => ({
      title: source.title,
      text: source.text,
      editable: source.path !== null,
    });
    const named = sources.find((source) => source.path !== null)?.path ?? null;
    const fileName = named === null ? null : basename(named);
    let texts: string[];
    if (third) {
      texts = await this.deps.view.showDiff3({
        title: sources.map((source) => source.title).join(" ↔ "),
        fileName,
        panes: [side(first), side(second), side(third)],
      });
    } else {
      const result = await this.deps.view.showDiff({
        title: `${first.title} ↔ ${second.title}`,
        fileName,
        left: side(first),
        right: side(second),
      });
      texts = [result.left, result.right];
    }
    for (const [index, source] of sources.entries()) {
      const text = texts[index];
      if (source.path !== null && text !== undefined && text !== source.text) {
        await this.applyEdit(source.path, text);
      }
    }
  }

  /** The text of `path`: its tab's if it is open (unsaved edits included), else the file's. */
  private async source(path: string, title = basename(path)): Promise<Source | null> {
    const tab = this.tabFor(path);
    if (tab) return { path, title, text: normalizeNewlines(this.deps.editor.getText(tab.id)) };
    const text = await this.read(path);
    return text === null ? null : { path, title, text: normalizeNewlines(text) };
  }

  private async folderSources(
    roots: string[],
    names: string[],
    file: ComparedFile,
  ): Promise<Source[] | null> {
    const sources: Source[] = [];
    for (const [index, root] of roots.entries()) {
      const name = names[index] ?? root;
      if (file.groups[index] === null || file.groups[index] === undefined) {
        sources.push({ path: null, title: `${name}: (missing)`, text: "" });
        continue;
      }
      const source = await this.source(joinPath(root, file.path), `${name}/${file.path}`);
      if (source === null) return null;
      sources.push(source);
    }
    return sources;
  }

  /** Puts edited text into the file's tab, opening it first if needed. */
  private async applyEdit(path: string, text: string): Promise<void> {
    if (!this.tabFor(path)) await this.deps.app.openPath(path);
    const tab = this.tabFor(path);
    if (tab) this.deps.editor.editText(tab.id, text);
  }

  private tabFor(path: string): OpenTab | null {
    return this.deps.app.openTabs.find((tab) => tab.path === path) ?? null;
  }

  private async compareFolders(roots: string[]): Promise<FolderComparison | null> {
    try {
      return await this.deps.backend.compareFolders(roots);
    } catch (error) {
      this.report(error);
      return null;
    }
  }

  private async clipboardText(): Promise<string | null> {
    try {
      return await this.deps.clipboard.readText();
    } catch (error) {
      this.report(error);
      return null;
    }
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
