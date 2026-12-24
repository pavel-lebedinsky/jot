// The commit panel: changed files in groups with checkboxes, a message box,
// Amend, and the Commit button. All state lives in the `Commit` controller;
// this only draws its model and reports what the user did.

import type { CommitGroupModel, CommitModel, CommitViewPort } from "../commit";
import type { ChangeRow, Group } from "../core/changelist";
import type { GitState } from "../core/gitstatus";
import { TreeSelection } from "../core/treeselection";
import type { CommitMenuRow } from "../menus";
import { fileIconElement } from "./icons";

export interface CommitHandlers {
  toggle(path: string): void;
  toggleGroup(group: Group): void;
  setMessage(message: string): void;
  setAmend(amend: boolean): void;
  commit(): void;
  /** Right-click: the selected files, in the order they are listed. */
  showContextMenu(selection: CommitMenuRow[]): void;
  /** Double-click on a changed file. */
  showDiff(path: string): void;
  /** Double-click on a conflicted file. */
  resolve(path: string): void;
  open(path: string): void;
}

/** The letter shown for each state. */
const LETTERS: Record<GitState, string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  untracked: "U",
  ignored: "!",
  conflicted: "C",
};

export class CommitView implements CommitViewPort {
  readonly element = el("div", "commit-panel");
  private readonly list = el("div", "commit-list");
  private readonly message = el("textarea", "commit-message");
  private readonly amend = el("input");
  private readonly hint = el("div", "commit-hint");
  private readonly error = el("pre", "commit-error");
  private readonly button = el("button", "commit-button");
  private readonly selection = new TreeSelection();
  /** The listed files in order, with their groups. */
  private rows: CommitMenuRow[] = [];

  constructor(private readonly handlers: CommitHandlers) {
    this.message.placeholder = "Commit message (⌘↩ to commit)";
    this.message.spellcheck = true;
    this.message.rows = 4;
    this.message.addEventListener("input", () => handlers.setMessage(this.message.value));
    this.message.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        handlers.commit();
      }
    });

    this.amend.type = "checkbox";
    this.amend.addEventListener("change", () => handlers.setAmend(this.amend.checked));
    const amendLabel = el("label", "commit-amend");
    amendLabel.append(this.amend, "Amend last commit");

    this.error.hidden = true;
    this.button.type = "button";
    this.button.addEventListener("click", () => handlers.commit());

    const options = el("div", "commit-options");
    options.append(amendLabel, this.button);
    const form = el("div", "commit-form");
    form.append(this.message, this.error, options, this.hint);
    this.element.append(this.list, form);

    this.list.addEventListener("click", (event) => this.onClick(event));
    this.list.addEventListener("dblclick", (event) => {
      const row = rowOf(event);
      if (!row?.dataset.path) return;
      if (row.dataset.group === "conflicts") handlers.resolve(row.dataset.path);
      else if (row.dataset.group === "changes") handlers.showDiff(row.dataset.path);
      else handlers.open(row.dataset.path);
    });
    this.list.addEventListener("contextmenu", (event) => {
      const row = rowOf(event);
      if (!row?.dataset.path) return;
      event.preventDefault();
      if (!this.selection.has(row.dataset.path)) {
        this.selection.select(row.dataset.path);
        this.markSelection();
      }
      handlers.showContextMenu(
        this.selection.paths.flatMap((path) => {
          const found = this.rows.find((candidate) => candidate.path === path);
          return found ? [found] : [];
        }),
      );
    });
  }

  focus(): void {
    this.message.focus();
  }

  render(model: CommitModel): void {
    this.rows = model.groups.flatMap((group) =>
      group.rows.map((row) => ({ path: row.path, group: group.group, state: row.state })),
    );
    this.selection.retain(new Set(this.rows.map((row) => row.path)));

    this.list.replaceChildren(
      ...(model.groups.length === 0
        ? [text("div", "commit-empty", "No changes")]
        : model.groups.map((group) => this.groupElement(group))),
    );
    this.markSelection();

    // Never overwrite what is being typed: it only differs when the
    // controller changed it (an amend, a finished commit).
    if (this.message.value !== model.message) this.message.value = model.message;
    this.amend.checked = model.amend;
    this.amend.disabled = model.busy;
    this.button.disabled = !model.canCommit;
    this.button.textContent = model.busy
      ? "Committing…"
      : model.merging
        ? "Commit Merge"
        : model.amend
          ? "Amend"
          : "Commit";
    this.hint.textContent = model.hint ?? "";
    this.error.hidden = model.error === null;
    this.error.textContent = model.error ?? "";
  }

  private groupElement(group: CommitGroupModel): HTMLElement {
    const section = el("div", "commit-group");
    const header = el("div", "commit-group-header");
    const box = el("input");
    box.type = "checkbox";
    box.checked = group.selection === "all";
    box.indeterminate = group.selection === "some";
    box.disabled = group.group === "conflicts";
    box.addEventListener("change", () => this.handlers.toggleGroup(group.group));
    header.append(
      box,
      text("span", "commit-group-title", group.title),
      text("span", "commit-group-count", String(group.rows.length)),
    );
    section.append(header, ...group.rows.map((row) => this.rowElement(row)));
    return section;
  }

  private rowElement(row: ChangeRow): HTMLElement {
    const element = el("div", "commit-row");
    element.dataset.path = row.path;
    element.dataset.group = row.group;
    element.dataset.state = row.state;
    element.title = row.renamedFrom === null ? row.path : `${row.renamedFrom} → ${row.path}`;
    const box = el("input");
    box.type = "checkbox";
    box.checked = row.included;
    box.disabled = row.group === "conflicts";
    box.addEventListener("change", () => this.handlers.toggle(row.path));
    element.append(
      box,
      fileIconElement(row.name),
      text("span", "commit-name", row.name),
      text("span", "commit-dir", row.dir),
      text("span", "commit-letter", LETTERS[row.state]),
    );
    return element;
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement) return;
    const path = rowOf(event)?.dataset.path;
    if (path === undefined) return;
    if (event.metaKey || event.ctrlKey) this.selection.toggle(path);
    else if (event.shiftKey)
      this.selection.extend(
        path,
        this.rows.map((row) => row.path),
      );
    else this.selection.select(path);
    this.markSelection();
  }

  private markSelection(): void {
    this.list.querySelectorAll<HTMLElement>(".commit-row").forEach((row) => {
      row.classList.toggle("selected", this.selection.has(row.dataset.path ?? ""));
    });
  }
}

function rowOf(event: MouseEvent): HTMLElement | null {
  return (event.target as HTMLElement).closest<HTMLElement>(".commit-row");
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className !== undefined) created.className = className;
  return created;
}

function text(tag: "div" | "span", className: string, content: string): HTMLElement {
  const created = el(tag, className);
  created.textContent = content;
  return created;
}
