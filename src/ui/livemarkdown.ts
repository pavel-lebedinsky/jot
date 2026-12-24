// Live Markdown ("what you see is what you get"): the document stays the
// Markdown text, and decorations draw it formatted. The markers of a piece
// (`**`, `#`, a link's address…) show only while the cursor or selection
// touches it, so it can be edited as text. Nothing here rewrites the text,
// except ticking a task's checkbox.

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type EditorState, type Extension, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

import { renderMarkdown } from "../core/markdown";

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
        if (!onLines(from, to)) marks.push({ kind: "hide", from, to: withSpace(to) });
      } else if (name in INLINE) {
        marks.push({ kind: "style", from, to, class: INLINE[name] ?? "" });
      } else if (INLINE_MARKS.has(name) && parent && parent.name in INLINE) {
        if (!touches(parent.from, parent.to)) marks.push({ kind: "hide", from, to });
      } else if (name === "Link") {
        link(node.node);
      } else if (name === "URL" && parent?.name !== "Link" && parent?.name !== "Image") {
        const href = doc.sliceString(from, to);
        marks.push({ kind: "style", from, to, class: "cm-md-link", href });
      } else if (name === "Image") {
        if (!touches(from, to)) {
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
        if (!onLines(from, to)) marks.push({ kind: "hide", from, to: withSpace(to) });
      } else if (name === "ListMark") {
        if (onLines(from, from)) return;
        const task = parent?.getChild("Task");
        if (task) marks.push({ kind: "hide", from, to: withSpace(to) });
        else if (parent?.parent?.name === "BulletList") marks.push({ kind: "bullet", from, to });
      } else if (name === "TaskMarker") {
        if (!onLines(from, from)) {
          const checked = /x/i.test(doc.sliceString(from, to));
          marks.push({ kind: "task", from, to, checked });
        }
      } else if (name === "HorizontalRule") {
        if (!onLines(from, to)) marks.push({ kind: "rule", from, to });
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
        if (!touches(from, to)) marks.push({ kind: "hide", from, to: from + 1 });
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
    if (!touches(node.from, node.to)) {
      marks.push({ kind: "hide", from: open.from, to: open.to });
      marks.push({ kind: "hide", from: close.from, to: node.to });
    }
  }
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

function decorations(state: EditorState, options: LiveOptions): DecorationSet {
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
  return Decoration.set(ranges, true);
}

/** The extension that draws a Markdown document formatted. */
export function liveMarkdown(options: LiveOptions): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => decorations(state, options),
    update(value, transaction) {
      const redraw =
        transaction.docChanged ||
        transaction.selection !== undefined ||
        transaction.reconfigured ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state);
      return redraw ? decorations(transaction.state, options) : value;
    },
    provide: (from) => EditorView.decorations.from(from),
  });
  return [
    markdown({ base: markdownLanguage, codeLanguages: languages }),
    field,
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
