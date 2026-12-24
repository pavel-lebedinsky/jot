// Live Markdown ("what you see is what you get"): the document stays the
// Markdown text, and decorations draw it formatted, without its symbols.
// Formatting is done with the toolbar and shortcuts (`markdownformat.ts`);
// the cursor steps over the hidden symbols, and Backspace and Delete remove
// what is seen. A code block shows its fences, and a table its text, while
// the cursor is in it.

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  EditorSelection,
  EditorState,
  type Extension,
  findClusterBreak,
  Prec,
  type Range,
  StateField,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type KeyBinding,
  keymap,
  WidgetType,
} from "@codemirror/view";

import { renderMarkdown } from "../core/markdown";
import { toggleInline } from "./markdownformat";

export interface LiveOptions {
  /** Follows a link (Cmd or Ctrl + click). */
  openLink(href: string): void;
  /** The source to show an image with; `null` if it cannot be shown. */
  loadImage(src: string): Promise<string | null>;
}

/** What one stretch of the document is drawn as. */
export type LiveMark =
  | { kind: "line"; at: number; class: string }
  | { kind: "style"; from: number; to: number; class: string; href?: string }
  | { kind: "hide"; from: number; to: number }
  | { kind: "bullet" | "rule"; from: number; to: number }
  | { kind: "task"; from: number; to: number; checked: boolean }
  | { kind: "image"; from: number; to: number; src: string; alt: string }
  | { kind: "table"; from: number; to: number; source: string };

const INLINE: Record<string, string> = {
  StrongEmphasis: "cm-md-strong",
  Emphasis: "cm-md-emphasis",
  Strikethrough: "cm-md-strike",
  InlineCode: "cm-md-code",
};
const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "CodeMark"]);
/** How long to wait for the parser before drawing what it has. */
const PARSE_MS = 100;

/** How `state` is drawn: pure, so it can be tested without a screen. */
export function liveMarks(state: EditorState): LiveMark[] {
  const marks: LiveMark[] = [];
  const { doc, selection } = state;
  const touches = (from: number, to: number) =>
    selection.ranges.some((range) => range.from <= to && range.to >= from);
  const onLines = (from: number, to: number) => touches(doc.lineAt(from).from, doc.lineAt(to).to);
  const eachLine = (from: number, to: number, name: string) => {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      marks.push({ kind: "line", at: line.from, class: name });
      pos = line.to + 1;
    }
  };
  /** Also hides the space after a `#`, `>` or list marker. */
  const withSpace = (to: number) => (doc.sliceString(to, to + 1) === " " ? to + 1 : to);

  const tree = ensureSyntaxTree(state, doc.length, PARSE_MS) ?? syntaxTree(state);
  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node;
      const parent = node.node.parent;
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) {
        eachLine(from, to, `cm-md-heading cm-md-h${heading[1]}`);
      } else if (name === "HeaderMark" && parent?.name.startsWith("ATX")) {
        marks.push({ kind: "hide", from, to: withSpace(to) });
      } else if (name in INLINE) {
        marks.push({ kind: "style", from, to, class: INLINE[name] ?? "" });
      } else if (INLINE_MARKS.has(name) && parent && parent.name in INLINE) {
        marks.push({ kind: "hide", from, to });
      } else if (name === "Link") {
        link(node.node);
      } else if (name === "URL" && parent?.name !== "Link" && parent?.name !== "Image") {
        const href = doc.sliceString(from, to);
        marks.push({ kind: "style", from, to, class: "cm-md-link", href });
      } else if (name === "Image") {
        {
          const url = node.node.getChild("URL");
          const close = doc.sliceString(from, to).indexOf("](");
          marks.push({
            kind: "image",
            from,
            to,
            src: url ? doc.sliceString(url.from, url.to) : "",
            alt: close < 0 ? "" : doc.sliceString(from + 2, from + close),
          });
          return false;
        }
      } else if (name === "Blockquote") {
        eachLine(from, to, "cm-md-quote");
      } else if (name === "QuoteMark") {
        marks.push({ kind: "hide", from, to: withSpace(to) });
      } else if (name === "ListMark") {
        const task = parent?.getChild("Task");
        if (task) marks.push({ kind: "hide", from, to: withSpace(to) });
        else if (parent?.parent?.name === "BulletList") marks.push({ kind: "bullet", from, to });
      } else if (name === "TaskMarker") {
        const checked = /x/i.test(doc.sliceString(from, to));
        marks.push({ kind: "task", from, to, checked });
      } else if (name === "HorizontalRule") {
        marks.push({ kind: "rule", from, to });
      } else if (name === "FencedCode") {
        eachLine(from, to, "cm-md-codeblock");
        if (!onLines(from, to)) {
          for (const child of [
            ...node.node.getChildren("CodeMark"),
            ...node.node.getChildren("CodeInfo"),
          ]) {
            marks.push({ kind: "hide", from: child.from, to: child.to });
          }
        }
        return false;
      } else if (name === "Table") {
        // Drawn whole while the cursor is elsewhere, else edited as text.
        const start = doc.lineAt(from).from;
        const end = doc.lineAt(to).to;
        if (touches(start, end)) eachLine(start, end, "cm-md-table-source");
        else {
          marks.push({ kind: "table", from: start, to: end, source: doc.sliceString(start, end) });
          return false;
        }
      } else if (name === "Escape") {
        marks.push({ kind: "hide", from, to: from + 1 });
      }
      return undefined;
    },
  });
  return marks;

  /** `[text](address)`: the text as a link, the rest hidden. */
  function link(node: ReturnType<typeof syntaxTree>["topNode"]): void {
    const [open, close] = node.getChildren("LinkMark");
    const url = node.getChild("URL");
    // A bare `[text]` is not a link to anywhere.
    if (!open || !close || !url) return;
    const href = doc.sliceString(url.from, url.to);
    marks.push({ kind: "style", from: open.to, to: close.from, class: "cm-md-link", href });
    marks.push({ kind: "hide", from: open.from, to: open.to });
    marks.push({ kind: "hide", from: close.from, to: node.to });
  }
}

/** What takes no cursor positions: it is stepped over and deleted whole. */
const HIDDEN = new Set<LiveMark["kind"]>(["hide", "bullet", "rule", "task", "image", "table"]);
/** A line's quote marks, then its heading, task, bullet or number. */
const PREFIX =
  /^\s*(?:>[ \t]?)*(?:#{1,6}[ \t]+|[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)?/;

const prefixLength = (text: string) => PREFIX.exec(text)?.[0].replace(/^\s+$/, "").length ?? 0;

/** The formatted stretch that holds nothing but `from`–`to`, if one does. */
function onlyContent(
  state: EditorState,
  from: number,
  to: number,
): { from: number; to: number } | null {
  for (let node = syntaxTree(state).resolveInner(from, 1); node.parent; node = node.parent) {
    if (!(node.name in INLINE) && node.name !== "Link") continue;
    const marks = node.getChildren(
      node.name === "Link"
        ? "LinkMark"
        : node.name === "InlineCode"
          ? "CodeMark"
          : node.name === "Strikethrough"
            ? "StrikethroughMark"
            : "EmphasisMark",
    );
    const open = marks[0];
    const close = marks[1];
    if (open && close && open.to === from && close.from === to) {
      return { from: node.from, to: node.to };
    }
  }
  return null;
}

/**
 * Backspace (-1) or Delete (1) as seen on screen; `null` where the ordinary
 * one does the right thing. At the start of a heading, list item or quote,
 * Backspace turns it back into plain text.
 */
export function deleteVisible(state: EditorState, direction: -1 | 1): TransactionSpec | null {
  if (state.readOnly || state.selection.ranges.length > 1) return null;
  const { main } = state.selection;
  const remove = (from: number, to: number): TransactionSpec => ({
    changes: { from, to },
    selection: { anchor: from },
    userEvent: direction < 0 ? "delete.backward" : "delete.forward",
  });
  if (!main.empty) {
    // All of a formatted stretch takes its symbols with it.
    const whole = onlyContent(state, main.from, main.to);
    return whole ? remove(whole.from, whole.to) : null;
  }

  const at = main.head;
  const line = state.doc.lineAt(at);
  const prefix = prefixLength(line.text);
  if (direction < 0 && prefix > 0 && at === line.from + prefix) return remove(line.from, at);

  const hidden = liveMarks(state).filter((mark) => mark.kind === "hide");
  let edge = at;
  for (;;) {
    const next = hidden.find((mark) =>
      direction < 0 ? mark.to === edge && mark.from < edge : mark.from === edge && mark.to > edge,
    );
    if (!next) break;
    edge = direction < 0 ? next.from : next.to;
  }
  if (direction < 0 ? edge <= line.from : edge >= line.to) return null;
  const other = line.from + findClusterBreak(line.text, edge - line.from, direction > 0);
  const [from, to] = direction < 0 ? [other, edge] : [edge, other];
  const whole = onlyContent(state, from, to);
  if (whole) return remove(whole.from, whole.to);
  return edge === at ? null : remove(from, to);
}

/**
 * Keeps the cursor out of the space before a hidden `#` or `>`: typing there
 * would undo the formatting unseen. Coming from the left edge of the text, it
 * goes to the end of the line above.
 */
const stayAfterPrefix = EditorState.transactionFilter.of((transaction) => {
  const { selection, startState } = transaction;
  if (!selection || transaction.docChanged || !selection.main.empty) return transaction;
  const { head } = selection.main;
  const line = transaction.newDoc.lineAt(head);
  const hidden = /^(?:#{1,6}[ \t]+|(?:>[ \t]?)+)/.exec(line.text)?.[0].length ?? 0;
  if (hidden === 0 || head >= line.from + hidden) return transaction;
  const before = startState.selection.main.head;
  const leftward = before === line.from + hidden && line.number > 1;
  const to = leftward ? line.from - 1 : line.from + hidden;
  return [transaction, { selection: EditorSelection.cursor(to), sequential: true }];
});

function shortcuts(): KeyBinding[] {
  const erase = (direction: -1 | 1) => (view: EditorView) => {
    const spec = deleteVisible(view.state, direction);
    if (spec) view.dispatch(spec);
    return spec !== null;
  };
  const format = (style: Parameters<typeof toggleInline>[1]) => (view: EditorView) => {
    if (!view.state.readOnly) {
      view.dispatch(toggleInline(view.state, style), { userEvent: "input.format" });
    }
    return true;
  };
  return [
    { key: "Backspace", run: erase(-1) },
    { key: "Delete", run: erase(1) },
    { key: "Mod-b", run: format("strong") },
    { key: "Mod-i", run: format("emphasis") },
    { key: "Mod-Shift-x", run: format("strike") },
    { key: "Mod-e", run: format("code") },
  ];
}

class TextWidget extends WidgetType {
  constructor(
    private readonly tag: string,
    private readonly name: string,
    private readonly text: string,
  ) {
    super();
  }
  override eq(other: TextWidget): boolean {
    return other.name === this.name;
  }
  toDOM(): HTMLElement {
    const element = document.createElement(this.tag);
    element.className = this.name;
    element.textContent = this.text;
    return element;
  }
}

class TaskWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly at: number,
  ) {
    super();
  }
  override eq(other: TaskWidget): boolean {
    return other.checked === this.checked && other.at === this.at;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-task";
    box.checked = this.checked;
    box.disabled = view.state.readOnly;
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("click", (event) => {
      event.preventDefault();
      toggleTask(view, this.at);
    });
    return box;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Ticks or unticks the `[ ]` at `at`. */
export function toggleTask(view: EditorView, at: number): void {
  if (view.state.readOnly) return;
  const marker = view.state.doc.sliceString(at, at + 3);
  if (!/^\[[ xX]\]$/.test(marker)) return;
  view.dispatch({
    changes: { from: at + 1, to: at + 2, insert: marker[1] === " " ? "x" : " " },
    userEvent: "input",
  });
}

class ImageWidget extends WidgetType {
  constructor(
    private readonly src: string,
    private readonly alt: string,
    private readonly options: LiveOptions,
  ) {
    super();
  }
  override eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM(view: EditorView): HTMLElement {
    const image = document.createElement("img");
    image.className = "cm-md-image";
    image.alt = this.alt || this.src;
    void this.options.loadImage(this.src).then((source) => {
      if (source === null) return;
      image.addEventListener("load", () => view.requestMeasure());
      image.src = source;
    });
    return image;
  }
}

class TableWidget extends WidgetType {
  constructor(private readonly source: string) {
    super();
  }
  override eq(other: TableWidget): boolean {
    return other.source === this.source;
  }
  toDOM(): HTMLElement {
    const element = document.createElement("div");
    element.className = "cm-md-table markdown-body";
    element.innerHTML = renderMarkdown(this.source);
    return element;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

interface Drawn {
  decorations: DecorationSet;
  /** The stretches the cursor steps over. */
  atomic: DecorationSet;
}

function draw(state: EditorState, options: LiveOptions): Drawn {
  // CodeMirror refuses a styled stretch of no length (the text of `[](url)`).
  const marks = liveMarks(state).filter((mark) => mark.kind !== "style" || mark.from < mark.to);
  const ranges: Range<Decoration>[] = marks.map((mark) => {
    switch (mark.kind) {
      case "line":
        return Decoration.line({ class: mark.class }).range(mark.at);
      case "style":
        return Decoration.mark({
          class: mark.class,
          ...(mark.href === undefined ? {} : { attributes: { "data-href": mark.href } }),
        }).range(mark.from, mark.to);
      case "hide":
        return Decoration.replace({}).range(mark.from, mark.to);
      case "bullet":
        return Decoration.replace({
          widget: new TextWidget("span", "cm-md-bullet", "•"),
        }).range(mark.from, mark.to);
      case "rule":
        return Decoration.replace({
          widget: new TextWidget("span", "cm-md-rule", ""),
        }).range(mark.from, mark.to);
      case "task":
        return Decoration.replace({ widget: new TaskWidget(mark.checked, mark.from) }).range(
          mark.from,
          mark.to,
        );
      case "image":
        return Decoration.replace({
          widget: new ImageWidget(mark.src, mark.alt, options),
        }).range(mark.from, mark.to);
      case "table":
        return Decoration.replace({ widget: new TableWidget(mark.source), block: true }).range(
          mark.from,
          mark.to,
        );
    }
  });
  const atomic = marks.flatMap((mark) =>
    HIDDEN.has(mark.kind) && "from" in mark && mark.from < mark.to
      ? [Decoration.replace({}).range(mark.from, mark.to)]
      : [],
  );
  return { decorations: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true) };
}

/** The extension that draws a Markdown document formatted. */
export function liveMarkdown(options: LiveOptions): Extension {
  const field = StateField.define<Drawn>({
    create: (state) => draw(state, options),
    update(value, transaction) {
      const redraw =
        transaction.docChanged ||
        transaction.selection !== undefined ||
        transaction.reconfigured ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state);
      return redraw ? draw(transaction.state, options) : value;
    },
    provide: (from) => [
      EditorView.decorations.from(from, (drawn) => drawn.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(from).atomic),
    ],
  });
  return [
    markdown({ base: markdownLanguage, codeLanguages: languages }),
    field,
    stayAfterPrefix,
    Prec.highest(keymap.of(shortcuts())),
    EditorView.lineWrapping,
    EditorView.editorAttributes.of({ class: "cm-live" }),
    EditorView.domEventHandlers({
      mousedown(event) {
        if (!event.metaKey && !event.ctrlKey) return false;
        const link = (event.target as HTMLElement).closest<HTMLElement>("[data-href]");
        if (!link?.dataset.href) return false;
        options.openLink(link.dataset.href);
        event.preventDefault();
        return true;
      },
    }),
  ];
}
