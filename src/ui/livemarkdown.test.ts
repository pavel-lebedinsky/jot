// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { liveMarkdown, liveMarks, toggleTask } from "./livemarkdown";

const options = { openLink: () => {}, loadImage: () => Promise.resolve(null) };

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
  it("hides markers away from the cursor and shows them beside it", () => {
    expect(visible("# Head\n\n**bold** and *it* `c` ~~no~~\n\nend")).toBe(
      "Head\n\nbold and it c no\n\nend",
    );
    expect(visible("**bo|cursor|ld** and *it*\n\nend")).toBe("**bold** and it\n\nend");
    expect(visible("# He|cursor|ad\n\n**b**\n")).toBe("# Head\n\nb\n");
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
    expect(kinds("| a |\n|---|\n| 1|cursor| |\n")).not.toContain("table");
  });

  it("keeps numbered list markers", () => {
    expect(kinds("1. one\n2. two\n\nend")).toEqual([]);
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
