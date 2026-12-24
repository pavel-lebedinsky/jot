// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { deleteVisible, liveMarkdown, liveMarks, toggleTask } from "./livemarkdown";

const options = {
  openLink: () => {},
  loadImage: () => Promise.resolve(null),
  ask: () => Promise.resolve(null),
  onSelection: () => {},
};

/** The document with the cursor at `|`, or at the end. */
function state(marked: string, readOnly = false): EditorState {
  const at = marked.indexOf("|cursor|");
  const doc = marked.replace("|cursor|", "");
  return EditorState.create({
    doc,
    selection: { anchor: at < 0 ? doc.length : at },
    extensions: [liveMarkdown(options), EditorState.readOnly.of(readOnly)],
  });
}

/** The text left once the hidden markers are taken out. */
function visible(marked: string): string {
  const current = state(marked);
  let text = current.doc.toString();
  const hidden = liveMarks(current)
    .flatMap((mark) => (mark.kind === "hide" ? [mark] : []))
    .sort((a, b) => b.from - a.from);
  for (const { from, to } of hidden) text = text.slice(0, from) + text.slice(to);
  return text;
}

const kinds = (marked: string) => liveMarks(state(marked)).map((mark) => mark.kind);

describe("live Markdown", () => {
  it("hides the symbols, with the cursor on them too", () => {
    expect(visible("# Head\n\n**bold** and *it* `c` ~~no~~\n\nend")).toBe(
      "Head\n\nbold and it c no\n\nend",
    );
    expect(visible("# Head\n\n**bo|cursor|ld**\n\n> q\n")).toBe("Head\n\nbold\n\nq\n");
  });

  it("keeps the cursor after a heading's hidden mark", () => {
    const start = state("one\n## Two\n");
    const at = (anchor: number) =>
      start.update({ selection: { anchor } }).state.selection.main.head;
    // "## " is 4–7: landing inside it goes to the text…
    expect(at(4)).toBe(7);
    expect(at(5)).toBe(7);
    // …and stepping left from the text goes up a line.
    const onText = start.update({ selection: { anchor: 7 } }).state;
    expect(onText.update({ selection: { anchor: 4 } }).state.selection.main.head).toBe(3);
  });

  /** The text after Backspace or Delete; `null` where the ordinary key is right. */
  const erased = (marked: string, direction: -1 | 1): string | null => {
    const current = state(marked);
    const spec = deleteVisible(current, direction);
    return spec ? current.update(spec).state.doc.toString() : null;
  };

  it("deletes what is seen, not the hidden symbol beside it", () => {
    expect(erased("a **bold**|cursor| z", -1)).toBe("a **bol** z");
    expect(erased("a |cursor|**bold** z", 1)).toBe("a **old** z");
    expect(erased("see [docs](u)|cursor|.", -1)).toBe("see [doc](u).");
    // The last letter takes the symbols with it.
    expect(erased("a **b**|cursor| z", -1)).toBe("a  z");
    expect(erased("plain|cursor| text", -1)).toBeNull();
  });

  it("turns a heading, list item or quote back into text at its start", () => {
    expect(erased("## |cursor|Head", -1)).toBe("Head");
    expect(erased("- |cursor|item", -1)).toBe("item");
    expect(erased("- [ ] |cursor|task", -1)).toBe("task");
    expect(erased("> |cursor|said", -1)).toBe("said");
  });

  it("shows a link as its text", () => {
    expect(visible("see [the docs](http://x.y/z) now\n\nend")).toBe("see the docs now\n\nend");
    expect(liveMarks(state("[a](b.md)\n\nend"))).toContainEqual(
      expect.objectContaining({ class: "cm-md-link", href: "b.md" }),
    );
  });

  it("draws bullets, tasks, rules, images and tables", () => {
    const doc = "- one\n- [x] two\n\n---\n\n![pic](a.png)\n\n| a |\n|---|\n| 1 |\n\nend";
    expect(kinds(doc)).toEqual(
      expect.arrayContaining(["bullet", "task", "rule", "image", "table"]),
    );
    expect(liveMarks(state(doc))).toContainEqual(
      expect.objectContaining({ kind: "image", src: "a.png", alt: "pic" }),
    );
    // A table stays a table with the cursor in it; in a quote it stays text.
    expect(kinds("| a |\n|---|\n| 1|cursor| |\n")).toContain("table");
    expect(kinds("> | a |\n> |---|\n> | 1 |\n")).not.toContain("table");
  });

  it("numbers a list as it would be rendered", () => {
    const numbers = liveMarks(state("3. one\n3. two\n\nend")).flatMap((mark) =>
      mark.kind === "number" ? [mark.text] : [],
    );
    expect(numbers).toEqual(["3.", "4."]);
  });

  it("hides code fences once closed, the cursor inside or not", () => {
    expect(kinds("```js\nx|cursor|\n```\n").filter((kind) => kind === "fence")).toHaveLength(2);
    expect(kinds("```js\nx")).not.toContain("fence");
  });

  it("follows link definitions and hides angle brackets and underlines", () => {
    expect(visible("[docs][d] and <http://a.b>\n\n[d]: http://x")).toBe(
      "docs and http://a.b\n\n[d]: http://x",
    );
    expect(visible("Title\n=====\n")).toBe("Title\n\n");
  });

  it("does not let one key take a table or a fence", () => {
    const table = "| a |\n|---|\n| 1 |\n";
    expect(erased(`${table}|cursor|x`, -1)).toBe(`${table}x`);
    expect(erased("```\nx\n|cursor|```\n", -1)).toBeNull();
    expect(erased("```\n|cursor|x\n```", -1)).toBe("```\nx\n```");
  });

  it("builds its decorations for awkward documents", () => {
    for (const doc of ["[](x)", "#", "> ", "```\n", "![](", "- [ ]", "**", "a\\*b\n\nend"]) {
      expect(() => new EditorView({ state: state(doc) }).destroy(), doc).not.toThrow();
    }
  });

  it("ticks a task by changing only its box, unless read-only", () => {
    const view = new EditorView({ state: state("- [ ] a\n") });
    toggleTask(view, 2);
    expect(view.state.doc.toString()).toBe("- [x] a\n");
    toggleTask(view, 2);
    expect(view.state.doc.toString()).toBe("- [ ] a\n");
    view.destroy();

    const locked = new EditorView({ state: state("- [ ] a\n", true) });
    toggleTask(locked, 2);
    expect(locked.state.doc.toString()).toBe("- [ ] a\n");
    locked.destroy();
  });
});
