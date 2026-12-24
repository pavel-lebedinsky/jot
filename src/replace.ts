// Replace in Files: tabs that are open are changed in the editor and left
// unsaved; other files are rewritten on disk.

import type { App } from "./app";
import { basename, errorMessage } from "./core/text";
import type { ChosenFile, SearchQuery, Skipped } from "./core/types";
import type { Backend, Dialogs, EditorPort } from "./ports";

export interface ReplaceRequest {
  query: SearchQuery;
  replacement: string;
  files: ChosenFile[];
  /** Matches on the chosen lines. */
  matches: number;
}

export interface ReplaceDeps {
  app: Pick<App, "openTabs">;
  editor: Pick<EditorPort, "getText" | "editText">;
  backend: Pick<Backend, "replaceText" | "replaceFiles">;
  dialogs: Pick<Dialogs, "confirm" | "showInfo" | "showError">;
  /** Files on disk were rewritten. */
  onWritten(): void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class Replace {
  constructor(private readonly deps: ReplaceDeps) {}

  /** Asks, then replaces. What was done, or `null` if nothing was. */
  async all(request: ReplaceRequest): Promise<string | null> {
    const { query, replacement, files, matches } = request;
    if (files.length === 0) return null;
    const confirmed = await this.deps.dialogs.confirm(
      `Replace ${count(matches, "match", "matches")} in ${count(files.length, "file")}?\n\n` +
        "Files open in tabs are changed there and left unsaved. Other files are rewritten " +
        "on disk, which cannot be undone here; in a Git repository you can roll them back " +
        "in the Commit panel.",
      "Replace",
    );
    if (!confirmed) return null;

    let replaced = 0;
    let changed = 0;
    let unsaved = 0;
    const skipped: Skipped[] = [];
    const closed: ChosenFile[] = [];
    for (const file of files) {
      const tab = this.deps.app.openTabs.find((candidate) => candidate.path === file.path);
      if (!tab) {
        closed.push(file);
        continue;
      }
      // Bytes have no file name to the rest of the app.
      if (tab.fileName === null) {
        skipped.push({ path: file.path, reason: "it is open in the hex editor" });
        continue;
      }
      try {
        const before = this.deps.editor.getText(tab.id);
        const result = await this.deps.backend.replaceText(before, query, replacement, file.lines);
        if (this.deps.editor.getText(tab.id) !== before) {
          skipped.push({ path: file.path, reason: "it was edited meanwhile" });
          continue;
        }
        if (result.changed > 0) {
          skipped.push({ path: file.path, reason: `${result.changed} line(s) changed` });
        }
        if (result.count === 0) continue;
        this.deps.editor.editText(tab.id, result.text);
        replaced += result.count;
        changed += 1;
        unsaved += 1;
      } catch (error) {
        skipped.push({ path: file.path, reason: errorMessage(error) });
      }
    }

    if (closed.length > 0) {
      try {
        const report = await this.deps.backend.replaceFiles(query, replacement, closed);
        replaced += report.count;
        changed += report.files;
        skipped.push(...report.skipped);
        if (report.files > 0) this.deps.onWritten();
      } catch (error) {
        void this.deps.dialogs.showError(errorMessage(error));
      }
    }

    if (skipped.length > 0) {
      const shown = skipped.slice(0, 10).map((s) => `• ${basename(s.path)}: ${s.reason}`);
      if (skipped.length > shown.length) shown.push(`…and ${skipped.length - shown.length} more`);
      void this.deps.dialogs.showInfo(`Some files were not fully replaced:\n${shown.join("\n")}`);
    }
    const note = unsaved > 0 ? ` (${count(unsaved, "open tab")} not saved yet)` : "";
    return `Replaced ${count(replaced, "match", "matches")} in ${count(changed, "file")}${note}.`;
  }
}
