// Formatting Markdown the way a word processor does: toggle bold on a
// selection, make paragraphs a list, set a link. Each works out the smallest
// change to the Markdown text; nothing else in the document is touched.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Line,
  type TransactionSpec,
} from "@codemirror/state";

import type { BlockStyle, FormatState, InlineStyle } from "../ports";

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

const INLINE: Record<InlineStyle, { node: string; mark: string }> = {
  strong: { node: "StrongEmphasis", mark: "**" },
  emphasis: { node: "Emphasis", mark: "*" },
  strike: { node: "Strikethrough", mark: "~~" },
  code: { node: "InlineCode", mark: "`" },
};
const INLINE_STYLES = Object.keys(INLINE) as InlineStyle[];

/** A line's quote marks, then its heading, task, bullet or number. */
const PREFIX =
  /^(\s*)((?:>[ \t]?)*)(#{1,6}[ \t]+|[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)?/;

function tree(state: EditorState) {
  return ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
}

/** The nodes around `from`–`to`, innermost first. */
function around(state: EditorState, from: number, to: number): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  const seen = new Set<string>();
  // Both sides, so a cursor at either end of a word counts as in it.
  for (const side of [-1, 1] as const) {
    for (
      let node: SyntaxNode | null = tree(state).resolveInner(from, side);
      node;
      node = node.parent
    ) {
      const key = `${node.name}:${node.from}:${node.to}`;
      if (node.from <= from && node.to >= to && !seen.has(key)) {
        seen.add(key);
        found.push(node);
      }
    }
  }
  return found;
}

const enclosing = (state: EditorState, from: number, to: number, name: string) =>
  around(state, from, to).find((node) => node.name === name) ?? null;

/** The opening and closing marks of an inline node. */
function marksOf(node: SyntaxNode): [SyntaxNode, SyntaxNode] | null {
  const marks = node.getChildren(
    node.name === "InlineCode"
      ? "CodeMark"
      : node.name === "Strikethrough"
        ? "StrikethroughMark"
        : "EmphasisMark",
  );
  const first = marks[0];
  const last = marks[marks.length - 1];
  return first && last && first !== last ? [first, last] : null;
}

// --------------------------------------------------------------- inline --

export function toggleInline(state: EditorState, style: InlineStyle): TransactionSpec {
  const { node: name, mark } = INLINE[style];
  return state.changeByRange((range) => {
    const existing = enclosing(state, range.from, range.to, name);
    const marks = existing && marksOf(existing);
    if (marks) {
      const [open, close] = marks;
      const removed = open.to - open.from;
      const move = (pos: number) => Math.max(open.from, Math.min(pos, close.from) - removed);
      return {
        changes: [
          { from: open.from, to: open.to },
          { from: close.from, to: close.to },
        ],
        range: EditorSelection.range(move(range.anchor), move(range.head)),
      };
    }

    let { from, to } = range;
    if (from === to) {
      const word = state.wordAt(from);
      if (!word) {
        // Nothing to format yet: type between the marks.
        return {
          changes: { from, insert: mark + mark },
          range: EditorSelection.cursor(from + mark.length),
        };
      }
      ({ from, to } = word);
    }

    // Each line by itself: marks do not reach across paragraphs.
    const changes: ChangeSpec[] = [];
    let start = -1;
    let end = -1;
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      const prefix = PREFIX.exec(line.text)?.[0].length ?? 0;
      let a = Math.max(from, line.from + prefix);
      let b = Math.min(to, line.to);
      // Marks must touch the text, not the spaces around it.
      while (a < b && /\s/.test(state.doc.sliceString(a, a + 1))) a++;
      while (b > a && /\s/.test(state.doc.sliceString(b - 1, b))) b--;
      if (a < b) {
        // The same style inside the selection would be doubled.
        tree(state).iterate({
          from: a,
          to: b,
          enter: (found) => {
            if (found.name !== name || found.from < a || found.to > b) return;
            const inner = marksOf(found.node);
            for (const part of inner ?? []) changes.push({ from: part.from, to: part.to });
          },
        });
        changes.push({ from: a, insert: mark }, { from: b, insert: mark });
        if (start < 0) start = a;
        end = b;
      }
      pos = line.to + 1;
    }
    if (start < 0) return { range };
    const set = state.changes(changes);
    return {
      changes,
      range: EditorSelection.range(set.mapPos(start, 1), set.mapPos(end, -1)),
    };
  });
}

// --------------------------------------------------------------- blocks --

function selectedLines(state: EditorState): Line[] {
  const lines = new Map<number, Line>();
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.to);
    for (let n = state.doc.lineAt(range.from).number; n <= last.number; n++) {
      // A selection ending at the start of a line does not take that line.
      if (n === last.number && !range.empty && range.to === last.from) continue;
      lines.set(n, state.doc.line(n));
    }
  }
  return [...lines.values()];
}

function styleOf(text: string): BlockStyle {
  const [, , quote = "", marker = ""] = PREFIX.exec(text) ?? [];
  if (marker.startsWith("#")) {
    const level = marker.trim().length;
    return level === 1 ? "h1" : level === 2 ? "h2" : "h3";
  }
  if (/\[[ xX]\]/.test(marker)) return "task";
  if (/^[-*+]/.test(marker)) return "bullet";
  if (/^\d/.test(marker)) return "ordered";
  return quote ? "quote" : "text";
}

/** Makes the selected paragraphs `style`; asking for what they are undoes it. */
export function setBlock(state: EditorState, style: BlockStyle): TransactionSpec | null {
  const { from, to } = state.selection.main;
  const fence = enclosing(state, from, to, "FencedCode");
  if (fence) return style === "code" || style === "text" ? unfence(state, fence) : null;
  if (enclosing(state, from, to, "Table")) return null;

  const lines = selectedLines(state);
  if (style === "code") {
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (!first || !last) return null;
    return {
      changes: [
        { from: first.from, insert: "```\n" },
        { from: last.to, insert: "\n```" },
      ],
      selection: { anchor: from + 4, head: to + 4 },
    };
  }

  const filled = lines.filter((line) => line.text.trim() !== "");
  const targets = filled.length > 0 ? filled : lines;
  const off = style !== "text" && targets.every((line) => styleOf(line.text) === style);
  const wanted = off ? "text" : style;
  let number = 0;
  const changes = targets.map((line) => {
    const [all, indent = "", quote = ""] = PREFIX.exec(line.text) ?? [""];
    number++;
    const marker = {
      text: "",
      quote: "",
      h1: "# ",
      h2: "## ",
      h3: "### ",
      bullet: "- ",
      ordered: `${number}. `,
      task: "- [ ] ",
      code: "",
    }[wanted];
    const isList = wanted === "bullet" || wanted === "ordered" || wanted === "task";
    // Lists stay quoted and indented; headings and text stand by themselves.
    const prefix = wanted === "quote" ? "> " : isList ? indent + quote + marker : marker;
    const kept = wanted === "quote" ? all.slice((indent + quote).length) : "";
    return { from: line.from, to: line.from + all.length, insert: prefix + kept };
  });
  const set = state.changes(changes);
  return { changes: set, selection: state.selection.map(set, 1) };
}

function unfence(state: EditorState, fence: SyntaxNode): TransactionSpec {
  const first = state.doc.lineAt(fence.from);
  const last = state.doc.lineAt(fence.to);
  const changes: ChangeSpec[] = [
    { from: first.from, to: Math.min(first.to + 1, state.doc.length) },
  ];
  if (last.number > first.number && /^\s*(```|~~~)/.test(last.text)) {
    changes.push({ from: Math.max(first.to + 1, last.from - 1), to: last.to });
  }
  return { changes };
}

// ---------------------------------------------------------------- links --

export interface LinkAt {
  from: number;
  to: number;
  text: string;
  url: string;
}

/** The link under the selection, or what a new link would cover. */
export function linkAt(state: EditorState): LinkAt {
  const { from, to } = state.selection.main;
  const node = enclosing(state, from, to, "Link");
  const url = node?.getChild("URL");
  const [open, close] = node?.getChildren("LinkMark") ?? [];
  if (node && url && open && close) {
    return {
      from: node.from,
      to: node.to,
      text: state.doc.sliceString(open.to, close.from),
      url: state.doc.sliceString(url.from, url.to),
    };
  }
  const word = from === to ? state.wordAt(from) : null;
  const range = { from: word?.from ?? from, to: word?.to ?? to };
  return { ...range, text: state.doc.sliceString(range.from, range.to), url: "" };
}

/** Links the selection (or changes its link) to `url`; empty removes the link. */
export function setLink(state: EditorState, url: string): TransactionSpec | null {
  const link = linkAt(state);
  const address = url.trim().replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  if (address === "" && link.url === "") return null;
  const text = link.text || address;
  const insert = address === "" ? text : `[${text}](${address})`;
  const start = link.from + (address === "" ? 0 : 1);
  return {
    changes: { from: link.from, to: link.to, insert },
    selection: { anchor: start, head: start + text.length },
  };
}

// ---------------------------------------------------------------- state --

/** What the toolbar shows for the selection. */
export function formatState(state: EditorState): FormatState {
  const { from, to } = state.selection.main;
  const nodes = around(state, from, to).map((node) => node.name);
  const block = nodes.includes("FencedCode") ? "code" : styleOf(state.doc.lineAt(from).text);
  return {
    block,
    inline: INLINE_STYLES.filter((style) => nodes.includes(INLINE[style].node)),
    link: nodes.includes("Link"),
    readOnly: state.readOnly,
  };
}
