// The two panes' editors, seen by the rest of the app as one: what concerns a
// tab goes to the editor holding it, what concerns the cursor to the focused
// one, and settings to both.

import type { ChangeSet } from "@codemirror/state";
import type { Settings } from "../core/settings";
import type { ViewState } from "../core/types";
import type { Location } from "../ports";
import type { SettingsTarget } from "../preferences";
import type { EditorPort, FormatAction, FormatState, StatusInfo, TextRange } from "../ports";
import type { SymbolList } from "../ports";
import type { EditorHost } from "./editor";

export class SplitEditor implements EditorPort, SettingsTarget {
  private readonly owners = new Map<string, EditorHost>();
  private readonly shown = new Map<EditorHost, string>();
  private focused: EditorHost;
  /** The two tabs of one document, each naming the other. */
  private readonly twins = new Map<string, string>();
  /** Of each such pair, the one without the undo history. */
  private readonly followers = new Set<string>();

  constructor(private readonly hosts: readonly [EditorHost, EditorHost]) {
    this.focused = hosts[0];
  }

  open(
    id: string,
    content: string,
    fileName: string | null,
    view: ViewState | null,
    readOnly?: boolean,
    binary?: boolean,
  ): void {
    this.focused.open(id, content, fileName, view, readOnly, binary);
    this.owners.set(id, this.focused);
  }

  /** Makes `id`, opened with the text of `of`, a second view of it. */
  link(id: string, of: string): void {
    this.twins.set(id, of).set(of, id);
    this.followers.add(id);
    this.owner(id).follow(id, this.owner(of).lineEndingOf(of));
  }

  /** A change in one view goes to the other. */
  edited(id: string, changes: ChangeSet, userEvent: string | undefined): void {
    const twin = this.twins.get(id);
    if (twin !== undefined) this.owner(twin).applyMirrored(twin, changes, userEvent);
  }

  /** Undo or redo asked of a follower is done where the history is. */
  history(id: string, redo: boolean): void {
    const leader = this.twins.get(id);
    if (leader !== undefined) this.owner(leader).runHistory(leader, redo);
  }

  private unlink(id: string): void {
    const twin = this.twins.get(id);
    if (twin === undefined) return;
    if (!this.followers.has(id)) this.owner(twin).adopt(twin, this.owner(id).historyOf(id));
    for (const each of [id, twin]) {
      this.twins.delete(each);
      this.followers.delete(each);
    }
  }

  arrange(panes: readonly [readonly string[], readonly string[]]): void {
    panes.forEach((ids, index) => {
      const host = this.hosts[index as 0 | 1];
      for (const id of ids) {
        const owner = this.owner(id);
        if (owner === host) continue;
        const doc = owner.detach(id);
        if (this.shown.get(owner) === id) this.shown.delete(owner);
        host.attach(id, doc);
        this.owners.set(id, host);
      }
    });
  }

  show(id: string, focus = true): void {
    const host = this.owner(id);
    if (focus) this.focused = host;
    // Already on screen: only the focus moves, so a click keeps its cursor.
    if (this.shown.get(host) === id) {
      if (focus) host.focus();
      return;
    }
    this.shown.set(host, id);
    host.show(id, focus);
  }

  close(id: string): void {
    this.unlink(id);
    const host = this.owner(id);
    host.close(id);
    this.owners.delete(id);
    if (this.shown.get(host) === id) this.shown.delete(host);
  }

  clear(): void {
    this.shown.clear();
    this.focused = this.hosts[0];
    for (const host of this.hosts) host.clear();
  }

  // --------------------------------------------------------------- a tab --

  getText(id: string): string {
    return this.owner(id).getText(id);
  }

  getTextStart(id: string, length: number): string {
    return this.owner(id).getTextStart(id, length);
  }

  getViewState(id: string): ViewState {
    return this.owners.get(id)?.getViewState(id) ?? { selection: null, scrollAnchor: null };
  }

  setFileName(id: string, fileName: string): void {
    this.owner(id).setFileName(id, fileName);
  }

  replaceText(id: string, content: string): void {
    this.owner(id).replaceText(id, content);
  }

  editText(id: string, content: string): void {
    this.owner(id).editText(id, content);
  }

  replaceRange(id: string, from: number, to: number, text: string): void {
    this.owner(id).replaceRange(id, from, to, text);
  }

  setLive(id: string, live: boolean): void {
    this.owner(id).setLive(id, live);
  }

  setChangeBase(id: string, base: string | null): void {
    this.owners.get(id)?.setChangeBase(id, base);
  }

  getSelection(id: string): TextRange | null {
    return this.owner(id).getSelection(id);
  }

  reveal(id: string, location: Location): void {
    this.owner(id).reveal(id, location);
  }

  getStatus(id: string): StatusInfo | null {
    return this.owners.get(id)?.getStatus(id) ?? null;
  }

  // ------------------------------------------------------- the focused one --

  format(action: FormatAction): void {
    this.focused.format(action);
  }

  formatState(): FormatState | null {
    return this.focused.formatState();
  }

  linkUrl(): string {
    return this.focused.linkUrl();
  }

  goToChange(direction: 1 | -1): void {
    this.focused.goToChange(direction);
  }

  selectAll(): void {
    this.focused.selectAll();
  }

  undo(): void {
    this.focused.undo();
  }

  redo(): void {
    this.focused.redo();
  }

  find(): void {
    this.focused.find();
  }

  goToLine(): void {
    this.focused.goToLine();
  }

  symbols(): SymbolList | null {
    return this.focused.symbols();
  }

  focus(): void {
    this.focused.focus();
  }

  // ----------------------------------------------------------------- both --

  applySettings(settings: Readonly<Settings>): void {
    for (const host of this.hosts) host.applySettings(settings);
  }

  setZoom(steps: number): void {
    for (const host of this.hosts) host.setZoom(steps);
  }

  toggleBlame(): void {
    for (const host of this.hosts) host.toggleBlame();
  }

  /** For the compare views, which are not a pane of their own. */
  paneExtensions(editable: boolean): ReturnType<EditorHost["paneExtensions"]> {
    return this.hosts[0].paneExtensions(editable);
  }

  languageFor(fileName: string | null): ReturnType<EditorHost["languageFor"]> {
    return this.hosts[0].languageFor(fileName);
  }

  private owner(id: string): EditorHost {
    const host = this.owners.get(id);
    if (!host) throw new Error(`no editor document for tab ${id}`);
    return host;
  }
}
