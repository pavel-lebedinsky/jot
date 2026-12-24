import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  editList,
  formatState,
  imageText,
  insertBlock,
  linkAt,
  setBlock,
  setLink,
  toggleInline,
} from "./markdownformat";

/** A document with its selection between `[[` and `]]`, or a cursor at `^`. */
function state(marked: string): EditorState {
  let from = marked.indexOf("[[");
  let to = marked.indexOf("]]") - 2;
  if (from < 0) from = to = marked.indexOf("^");
  const doc = marked.replace("[[", "").replace("]]", "").replace("^", "");
  return EditorState.create({
    doc,
    selection: from < 0 ? { anchor: 0 } : EditorSelection.single(from, to),
    extensions: [markdown({ base: markdownLanguage })],
  });
}

/** The document after `change`, its selection marked the same way. */
function after(marked: string, change: (s: EditorState) => TransactionSpec | null): string {
  const current = state(marked);
  const spec = change(current);
  const next = spec ? current.update(spec).state : current;
  const { from, to } = next.selection.main;
  const doc = next.doc.toString();
  return from === to
    ? `${doc.slice(0, from)}^${doc.slice(from)}`
    : `${doc.slice(0, from)}[[${doc.slice(from, to)}]]${doc.slice(to)}`;
}

describe("bold, italic and the like", () => {
  const bold = (s: EditorState) => toggleInline(s, "strong");

  it("wraps the selection, and unwraps it again", () => {
    expect(after("a [[word]] b", bold)).toBe("a **[[word]]** b");
    expect(after("a **[[word]]** b", bold)).toBe("a [[word]] b");
    expect(after("a **wo^rd** b", bold)).toBe("a wo^rd b");
  });

  it("takes the word at the cursor, or waits between new marks", () => {
    expect(after("a wo^rd", bold)).toBe("a **[[word]]**");
    expect(after("a ^", bold)).toBe("a **^**");
  });

  it("leaves outer spaces and line prefixes outside, line by line", () => {
    expect(after("[[ one ]]x", bold)).toBe(" **[[one]]** x");
    expect(after("- [[one\n- two]]", bold)).toBe("- **[[one**\n- **two]]**");
  });

  it("does not double what is already inside", () => {
    expect(after("[[a **b** c]]", bold)).toBe("**[[a b c]]**");
  });

  it("works for italic, strikethrough and code", () => {
    expect(after("[[x]]", (s) => toggleInline(s, "emphasis"))).toBe("*[[x]]*");
    expect(after("[[x]]", (s) => toggleInline(s, "strike"))).toBe("~~[[x]]~~");
    expect(after("`[[x]]`", (s) => toggleInline(s, "code"))).toBe("[[x]]");
  });
});

describe("paragraph styles", () => {
  const style = (name: Parameters<typeof setBlock>[1]) => (s: EditorState) => setBlock(s, name);
  const plain = (marked: string, name: Parameters<typeof setBlock>[1]) =>
    after(marked, style(name)).replace(/\[\[|\]\]|\^/g, "");

  it("changes a paragraph from one style to another", () => {
    expect(plain("Ti^tle", "h2")).toBe("## Title");
    expect(plain("## Ti^tle", "h1")).toBe("# Title");
    expect(plain("## Ti^tle", "text")).toBe("Title");
    expect(plain("- it^em", "h3")).toBe("### item");
  });

  it("makes several paragraphs a list, numbered in order, and back", () => {
    const three = "[[one\n\ntwo\nthree]]";
    expect(plain(three, "bullet")).toBe("- one\n\n- two\n- three");
    expect(plain(three, "ordered")).toBe("1. one\n\n2. two\n3. three");
    expect(plain("[[- one\n- two]]", "bullet")).toBe("one\ntwo");
    expect(plain("[[- one\n- two]]", "task")).toBe("- [ ] one\n- [ ] two");
  });

  it("quotes around what is there, and unquotes", () => {
    expect(plain("[[# A\nb]]", "quote")).toBe("> # A\n> b");
    expect(plain("> sa^id", "quote")).toBe("said");
  });

  it("fences a code block and removes the fence", () => {
    expect(plain("[[a\nb]]", "code")).toBe("```\na\nb\n```");
    expect(plain("```js\na^\n```\nend", "code")).toBe("a\nend");
  });

  it("leaves tables and code alone", () => {
    expect(setBlock(state("| a |\n|---|\n| ^1 |"), "h1")).toBeNull();
    expect(setBlock(state("```\n^x\n```"), "bullet")).toBeNull();
  });
});

describe("list items", () => {
  const list = (action: Parameters<typeof editList>[1]) => (s: EditorState) => editList(s, action);
  const plain = (marked: string, action: Parameters<typeof editList>[1]) =>
    after(marked, list(action)).replace(/\^/g, "");

  it("nests and unnests an item with what is under it", () => {
    expect(plain("- a\n- b^\n  - c", "indent")).toBe("- a\n  - b\n    - c");
    expect(plain("1. a\n2. b^", "indent")).toBe("1. a\n   2. b");
    expect(plain("- a\n  - b^\n    - c", "outdent")).toBe("- a\n- b\n  - c");
    expect(editList(state("- a^"), "indent")).toBeNull();
    expect(editList(state("- a^"), "outdent")).toBeNull();
  });

  it("moves an item among its neighbours, cursor and all", () => {
    expect(after("- a\n- b^\n  - c", list("up"))).toBe("- b^\n  - c\n- a");
    expect(after("- a^\n- b", list("down"))).toBe("- b\n- a^");
    expect(editList(state("- a^\n- b"), "up")).toBeNull();
  });
});

describe("inserting", () => {
  const insert = (what: Parameters<typeof insertBlock>[1]) => (s: EditorState) =>
    insertBlock(s, what);

  it("puts a block on lines of its own", () => {
    expect(after("text^", insert("rule"))).toBe("text\n\n---\n^");
    expect(after("a\n^\nb", insert("code"))).toBe("a\n\n```\n^\n```\n\nb");
    expect(after("^", insert("table"))).toContain("| Column 1 | Column 2 |");
  });

  it("writes an image", () => {
    expect(imageText("a [b]", "my file.png")).toBe("![a b](my%20file.png)");
  });
});

describe("links", () => {
  it("links the selection, changes the address and removes the link", () => {
    expect(after("see [[here]]", (s) => setLink(s, "http://a.b/x y"))).toBe(
      "see [[[here]]](http://a.b/x%20y)",
    );
    expect(linkAt(state("[he^re](old)"))).toMatchObject({ text: "here", url: "old" });
    expect(after("[he^re](old)", (s) => setLink(s, "new"))).toBe("[[[here]]](new)");
    expect(after("a [he^re](old) z", (s) => setLink(s, ""))).toBe("a [[here]] z");
    expect(setLink(state("he^re"), "")).toBeNull();
  });
});

describe("what the toolbar shows", () => {
  it("names the paragraph and the styles at the cursor", () => {
    expect(formatState(state("## a **b^** c"))).toEqual({
      block: "h2",
      inline: ["strong"],
      link: false,
      list: false,
      cell: false,
      readOnly: false,
    });
    expect(formatState(state("- [x] [l^](u)"))).toMatchObject({ block: "task", link: true });
    expect(formatState(state("```\n^\n```")).block).toBe("code");
  });
});
