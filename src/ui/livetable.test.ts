// @vitest-environment happy-dom
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { liveMarkdown } from "./livemarkdown";
import { editingView } from "./livetable";

const options = {
  openLink: () => {},
  loadImage: () => Promise.resolve(null),
  ask: () => Promise.resolve(null),
  onSelection: () => {},
};
const source = "intro\n\n| a | b |\n|---|---|\n| 1 | **2** |\n\nend";

describe("editing a table in live Markdown", () => {
  let view: EditorView;

  beforeEach(() => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: source, extensions: [history(), liveMarkdown(options)] }),
    });
  });
  afterEach(() => {
    view.destroy();
    document.body.replaceChildren();
  });

  const cell = (row: number, column: number) =>
    view.dom.querySelector(`[data-row="${row}"][data-column="${column}"]`) as HTMLElement;
  const open = (row: number, column: number): EditorView => {
    cell(row, column).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    return editingView(view);
  };
  const press = (name: string) =>
    (view.dom.querySelector(`[data-control="${name}"]`) as HTMLElement).click();
  const type = (editor: EditorView, text: string) =>
    editor.dispatch({
      changes: { from: editor.state.doc.length, insert: text },
      userEvent: "input.type",
    });
  const doc = () => view.state.doc.toString();
  const key = (editor: EditorView, name: string) =>
    editor.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
    );

  it("draws the cells formatted", () => {
    expect(cell(1, 1).innerHTML).toBe("<strong>2</strong>");
  });

  it("writes what is typed in a cell into the document", () => {
    const editor = open(1, 0);
    expect(editor).not.toBe(view);
    type(editor, "0 |x");
    expect(doc()).toBe(source.replace("| 1 |", "| 10 \\|x |"));
    // The same cell is still being edited.
    expect(editingView(view)).toBe(editor);
  });

  it("moves with Tab, adding a row at the end", () => {
    key(open(1, 1), "Tab");
    expect(doc()).toContain("| 1 | **2** |\n|  |  |");
    expect(editingView(view).state.doc.toString()).toBe("");
    type(editingView(view), "new");
    expect(cell(2, 0).textContent).toBe("new");
  });

  it("changes rows and columns from its controls", () => {
    open(1, 0);
    press("row-below");
    expect(doc().split("\n")).toHaveLength(8);
    press("column-right");
    expect(doc()).toContain("| a |  | b |");
    press("column-delete");
    press("row-delete");
    expect(doc()).toBe(source.replace("|---|---|", "|---|---|"));
    press("align-center");
    expect(doc()).toContain("| :-: |");
    press("delete");
    expect(doc()).toBe("intro\n\n\nend");
  });
});
