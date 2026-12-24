// A table in live Markdown: always drawn as a table. The cell being edited is a
// small live editor of its own, so it is formatted like the rest; what is typed
// in it goes straight into the document. Controls on the table change its rows,
// columns and alignment.

import { redo, undo } from "@codemirror/commands";
import { EditorSelection, EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView, keymap, WidgetType } from "@codemirror/view";

import { renderCell } from "../core/markdown";
import {
  type Align,
  alignColumn,
  alignOf,
  cellText,
  columnCount,
  deleteColumn,
  deleteRow,
  escapeCell,
  insertColumn,
  insertRow,
  parseTable,
  printTable,
  rowCount,
  setCell,
  type Table,
} from "../core/table";

interface Cell {
  editor: EditorView;
  element: HTMLElement;
  row: number;
  column: number;
}

/** The cell being edited in each document view. */
const active = new WeakMap<EditorView, Cell>();

/** Where formatting applies: the cell being edited, else the document. */
export function editingView(view: EditorView): EditorView {
  const cell = active.get(view);
  // Another tab, or a redraw, may have taken the table away.
  if (cell && !cell.element.isConnected) active.delete(view);
  return active.get(view)?.editor ?? view;
}

interface Context {
  view: EditorView;
  dom: HTMLElement;
  /** The extensions of a cell's editor. */
  cell: () => Extension;
}

/** The table's place in the document, and what is there now. */
function locate({ view, dom }: Context): { from: number; to: number; table: Table } {
  const from = view.state.doc.lineAt(view.posAtDOM(dom)).from;
  const lines = Number(dom.dataset.lines);
  const last = view.state.doc.line(view.state.doc.lineAt(from).number + lines - 1);
  return { from, to: last.to, table: parseTable(view.state.doc.sliceString(from, last.to)) };
}

/** Writes `table` over the one on screen, changing only what differs. */
function write(context: Context, table: Table): void {
  const { view } = context;
  const { from, to } = locate(context);
  const before = view.state.doc.sliceString(from, to);
  const after = printTable(table);
  if (before === after) return;
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  const most = Math.min(before.length, after.length) - start;
  while (end < most && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  view.dispatch({
    changes: {
      from: from + start,
      to: from + before.length - end,
      insert: after.slice(start, after.length - end),
    },
    userEvent: "input.table",
  });
}

function cellAt(dom: HTMLElement, row: number, column: number): HTMLElement | null {
  return dom.querySelector(`[data-row="${row}"][data-column="${column}"]`);
}

/** Puts the cell's editor away, showing the cell formatted again. */
export function closeCell(view: EditorView): void {
  const cell = active.get(view);
  if (!cell) return;
  active.delete(view);
  const text = cell.editor.state.doc.toString();
  cell.editor.destroy();
  cell.element.innerHTML = renderCell(escapeCell(text));
  cell.element.classList.remove("cm-md-editing");
}

function openCell(context: Context, row: number, column: number): void {
  const { view, dom } = context;
  const element = cellAt(dom, row, column);
  if (!element || view.state.readOnly) return;
  if (active.get(view)?.element === element) return;
  closeCell(view);

  const move = (step: number) => () => {
    const { table } = locate(context);
    const width = columnCount(table);
    const next = row * width + column + step;
    if (next < 0) return true;
    // Tab past the last cell makes a row, as in a word processor.
    if (next >= rowCount(table) * width) write(context, insertRow(table, rowCount(table)));
    openCell(context, Math.floor(next / width), next % width);
    return true;
  };
  const down = (step: number) => () => {
    const target = row + step;
    if (target >= 0 && target < rowCount(locate(context).table)) openCell(context, target, column);
    else leave(context, step > 0);
    return true;
  };

  element.textContent = "";
  element.classList.add("cm-md-editing");
  const editor: EditorView = new EditorView({
    parent: element,
    state: EditorState.create({
      doc: cellText(locate(context).table, row, column),
      extensions: [
        Prec.highest(
          keymap.of([
            { key: "Tab", run: move(1), shift: move(-1) },
            { key: "Enter", run: down(1) },
            { key: "ArrowDown", run: down(1) },
            { key: "ArrowUp", run: down(-1) },
            { key: "Escape", run: () => (leave(context, true), true) },
            // The document keeps the history, not the cell.
            { key: "Mod-z", run: () => undo(view), shift: () => redo(view) },
            { key: "Mod-y", run: () => redo(view) },
          ]),
        ),
        context.cell(),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || update.transactions.some((tr) => tr.isUserEvent("sync")))
            return;
          const { table } = locate(context);
          write(context, setCell(table, row, column, update.state.doc.toString()));
        }),
      ],
    }),
  });
  active.set(view, { editor, element, row, column });
  editor.dispatch({ selection: EditorSelection.cursor(editor.state.doc.length) });
  editor.focus();
}

/** Back to the text, after or before the table. */
function leave(context: Context, after: boolean): void {
  const { view } = context;
  const { from, to } = locate(context);
  closeCell(view);
  if (after && to === view.state.doc.length) {
    view.dispatch({ changes: { from: to, insert: "\n" }, userEvent: "input" });
  }
  view.dispatch({
    selection: { anchor: after ? to + 1 : Math.max(0, from - 1) },
    scrollIntoView: true,
  });
  view.focus();
}

/** Takes the whole table out of the document. */
function remove(context: Context): void {
  const { view } = context;
  const { from, to } = locate(context);
  closeCell(view);
  view.dispatch({
    changes: { from, to: Math.min(to + 1, view.state.doc.length) },
    selection: { anchor: from },
    userEvent: "delete",
  });
  view.focus();
}

type Control = [name: string, label: string, title: string];

const CONTROLS: Control[] = [
  ["row-above", "↥ Row", "Insert row above"],
  ["row-below", "↧ Row", "Insert row below"],
  ["row-delete", "− Row", "Delete row"],
  ["column-left", "↤ Col", "Insert column left"],
  ["column-right", "↦ Col", "Insert column right"],
  ["column-delete", "− Col", "Delete column"],
  ["align-left", "⇤", "Align column left"],
  ["align-center", "↔", "Center column"],
  ["align-right", "⇥", "Align column right"],
  ["delete", "✕ Table", "Delete table"],
];

function control(context: Context, name: string): void {
  const cell = active.get(context.view);
  if (name === "delete") {
    remove(context);
    return;
  }
  if (!cell) return;
  const { row, column } = cell;
  const { table } = locate(context);
  if (name.startsWith("align-")) {
    const align = name.slice("align-".length) as Exclude<Align, null>;
    // Asking for what it already is puts the default back.
    write(context, alignColumn(table, column, alignOf(table, column) === align ? null : align));
    cell.editor.focus();
    return;
  }
  const changed: Record<string, [Table, number, number]> = {
    "row-above": [insertRow(table, row), Math.max(1, row), column],
    "row-below": [insertRow(table, row + 1), row + 1, column],
    "row-delete": [deleteRow(table, row), Math.min(row, rowCount(table) - 2), column],
    "column-left": [insertColumn(table, column), row, column],
    "column-right": [insertColumn(table, column + 1), row, column + 1],
    "column-delete": [deleteColumn(table, column), row, Math.min(column, columnCount(table) - 2)],
  };
  const result = changed[name];
  if (!result) return;
  const [next, toRow, toColumn] = result;
  closeCell(context.view);
  write(context, next);
  openCell(context, toRow, Math.max(0, toColumn));
}

/** Draws the cells into `dom`, leaving the one being edited in place. */
function fill(context: Context, table: Table): void {
  const { dom, view } = context;
  const rows = rowCount(table);
  const width = columnCount(table);
  const body = dom.querySelector("tbody") as HTMLElement;
  const editing = active.get(view);
  const lines = [...body.querySelectorAll(":scope > tr")];
  const sameShape = lines.length === rows && lines.every((line) => line.children.length === width);
  if (!sameShape) {
    if (editing && dom.contains(editing.element)) closeCell(view);
    body.replaceChildren();
    for (let row = 0; row < rows; row++) {
      const line = document.createElement("tr");
      for (let column = 0; column < width; column++) {
        const cell = document.createElement(row === 0 ? "th" : "td");
        cell.dataset.row = String(row);
        cell.dataset.column = String(column);
        line.append(cell);
      }
      body.append(line);
    }
  }
  const current = active.get(view);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < width; column++) {
      const element = cellAt(dom, row, column);
      if (!element) continue;
      element.style.textAlign = alignOf(table, column) ?? "";
      const text = cellText(table, row, column);
      if (current?.element !== element) element.innerHTML = renderCell(text);
      else if (escapeCell(current.editor.state.doc.toString()).trim() !== text) {
        // Undo, or a change from elsewhere.
        current.editor.dispatch({
          changes: { from: 0, to: current.editor.state.doc.length, insert: text },
          userEvent: "sync",
        });
      }
    }
  }
}

export class TableWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly cell: () => Extension,
  ) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement("div");
    dom.className = "cm-md-table markdown-body";
    const context: Context = { view, dom, cell: this.cell };

    const controls = document.createElement("div");
    controls.className = "cm-md-table-controls";
    for (const [name, label, title] of CONTROLS) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.control = name;
      button.textContent = label;
      button.title = title;
      button.setAttribute("aria-label", title);
      // The cell keeps the focus.
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => control(context, name));
      controls.append(button);
    }
    const table = document.createElement("table");
    table.append(document.createElement("tbody"));
    dom.append(controls, table);

    table.addEventListener("mousedown", (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-row]");
      if (!cell || cell.classList.contains("cm-md-editing")) return;
      event.preventDefault();
      openCell(context, Number(cell.dataset.row), Number(cell.dataset.column));
    });
    // A link drawn in a cell must not take the window anywhere.
    table.addEventListener("click", (event) => event.preventDefault());

    this.draw(context);
    return dom;
  }

  private draw(context: Context): void {
    const lines = this.source.split("\n").length;
    context.dom.dataset.lines = String(lines);
    fill(context, parseTable(this.source));
  }

  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    this.draw({ view, dom, cell: this.cell });
    return true;
  }

  override destroy(dom: HTMLElement): void {
    // The editor of a cell goes with its table.
    for (const element of dom.querySelectorAll<HTMLElement>(".cm-editor")) {
      EditorView.findFromDOM(element)?.destroy();
    }
  }

  override ignoreEvent(): boolean {
    return true;
  }
}
