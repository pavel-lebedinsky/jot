// Keeps each open tab's change markers pointed at the right text: the
// file's last committed version. That text only changes when HEAD moves or
// the file's Git state changes (say, a new file is staged), so it is fetched
// when a tab opens and again only then.

import type { OpenTab } from "./app";

/** What the markers need to know about a tab. */
type MarkedTab = Pick<OpenTab, "id" | "path">;
import { joinPath } from "./core/text";
import type { GitStatus } from "./core/types";
import type { Backend, EditorPort } from "./ports";

export interface ChangesDeps {
  backend: Pick<Backend, "gitBaseText">;
  editor: Pick<EditorPort, "setChangeBase">;
  tabs(): MarkedTab[];
}

export class Changes {
  private inRepository = false;
  private head = "";
  /** Git's status code for each changed file, by absolute path. */
  private codes = new Map<string, string>();
  /** What each tab's base was last fetched for. */
  private fetched = new Map<string, string>();

  constructor(private readonly deps: ChangesDeps) {}

  /** A new Git status arrived (`null`: the folder is not a repository). */
  async sync(status: GitStatus | null): Promise<void> {
    if (status === null) {
      this.inRepository = false;
      this.codes.clear();
      for (const id of this.fetched.keys()) this.deps.editor.setChangeBase(id, null);
      this.fetched.clear();
      return;
    }
    this.inRepository = true;
    this.head = status.branch.oid ?? "";
    this.codes = new Map(
      status.files.map((file) => [joinPath(status.root, file.path), file.xy] as const),
    );
    await Promise.all(this.deps.tabs().map((tab) => this.load(tab, false)));
  }

  /** A tab was opened or got its first file. */
  async tabOpened(tab: MarkedTab): Promise<void> {
    if (this.inRepository) await this.load(tab, true);
  }

  private async load(tab: MarkedTab, force: boolean): Promise<void> {
    const { path } = tab;
    if (path === null) return;
    const key = `${path}|${this.head}|${this.codes.get(path) ?? ""}`;
    if (!force && this.fetched.get(tab.id) === key) return;
    this.fetched.set(tab.id, key);
    let base: string | null = null;
    try {
      base = await this.deps.backend.gitBaseText(path);
    } catch (error) {
      console.warn(`cannot read the last committed version of ${path}`, error);
    }
    // The tab may have been closed or moved to another file meanwhile.
    if (this.deps.tabs().some((open) => open.id === tab.id && open.path === path)) {
      this.deps.editor.setChangeBase(tab.id, base);
    }
  }
}
