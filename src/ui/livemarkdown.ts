// Live Markdown ("what you see is what you get"): the document stays the
// Markdown text, and decorations draw it formatted, without its symbols.
// Formatting is done with the toolbar and shortcuts (`markdownformat.ts`);
// the cursor steps over the hidden symbols, and Backspace and Delete remove
// what is seen. Code fences are never shown, and a table is edited cell by
// cell (`livetable.ts`). Raw HTML and link definitions stay as text.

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

import { closeCell, TableWidget } from "./livetable";
import { editList, formatState, imageText, toggleInline } from "./markdownformat";

export interface LiveOptions {
  /** Follows a link (Cmd or Ctrl + click). */
  openLink(href: string): void;
  /** The source to show an image with; `null` if it cannot be shown. */
  loadImage(src: string): Promise<string | null>;
  /** Asks for a line of text, such as an address; `null` if cancelled. */
  ask(placeholder: string, initial: string): Promise<string | null>;
  /** The cursor or selection moved within a table cell. */
  onSelection(): void;
}

/** What one stretch of the document is drawn as. */
export type LiveMark =
  | { kind: "line"; at: number; class: string }
  | { kind: "style"; from: number; to: number; class: string; href?: string }
  | { kind: "hide"; from: number; to: number }
  | { kind: "bullet" | "rule"; from: number; to: number }
  | { kind: "number" | "entity"; from: number; to: number; text: string }
  | { kind: "fence"; from: number; to: number; language: string | null }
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
  const { doc } = state;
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
  /** `[label]` → address, from the document's link definitions. */
  const references = new Map<string, string>();
  const label = (text: string) => text.replace(/^\[|\]$/g, "").toLowerCase();
  tree.iterate({
    enter: (node) => {
      if (node.name !== "LinkReference") return;
      const name = node.node.getChild("LinkLabel");
      const url = node.node.getChild("URL");
      if (name && url) {
        references.set(
          label(doc.sliceString(name.from, name.to)),
          doc.sliceString(url.from, url.to),
        );
      }
    },
  });
  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node;
      const parent = node.node.parent;
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) {
        eachLine(from, to, `cm-md-heading cm-md-h${heading[1]}`);
      } else if (name === "HeaderMark" && parent?.name.startsWith("ATX")) {
        marks.push({ kind: "hide", from, to: withSpace(to) });
      } else if (name === "HeaderMark" && parent?.name.startsWith("Setext")) {
        // The `===` or `---` under a heading.
        marks.push({ kind: "hide", from, to });
      } else if (name === "Autolink") {
        for (const mark of node.node.getChildren("LinkMark")) {
          marks.push({ kind: "hide", from: mark.from, to: mark.to });
        }
      } else if (name === "HardBreak") {
        if (doc.sliceString(from, from + 1) === "\\") {
          marks.push({ kind: "hide", from, to: from + 1 });
        }
      } else if (name === "Entity") {
        const text = decodeEntity(doc.sliceString(from, to));
        if (text !== null) marks.push({ kind: "entity", from, to, text });
      } else if (name === "HTMLBlock" || name === "LinkReference" || name === "CommentBlock") {
        eachLine(from, to, "cm-md-raw");
        return false;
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
        else if (parent?.parent) {
          // Numbered as it would be rendered, whatever the text says.
          const items = parent.parent.getChildren("ListItem");
          const start = items[0]?.getChild("ListMark");
          const base = start ? parseInt(doc.sliceString(start.from, start.to), 10) : 1;
          const at = items.findIndex((item) => item.from === parent.from);
          marks.push({ kind: "number", from, to, text: `${base + at}.` });
        }
      } else if (name === "TaskMarker") {
        const checked = /x/i.test(doc.sliceString(from, to));
        marks.push({ kind: "task", from, to, checked });
      } else if (name === "HorizontalRule") {
        marks.push({ kind: "rule", from, to });
      } else if (name === "FencedCode") {
        eachLine(from, to, "cm-md-codeblock");
        const fences = node.node.getChildren("CodeMark");
        const open = fences[0];
        const close = fences[1];
        // Only once closed: a fence being typed stays in sight.
        if (open && close) {
          const info = node.node.getChild("CodeInfo");
          const head = doc.lineAt(open.from);
          const foot = doc.lineAt(close.from);
          const language = info ? doc.sliceString(info.from, info.to) : "";
          marks.push({ kind: "fence", from: head.from, to: head.to, language });
          marks.push({ kind: "fence", from: foot.from, to: foot.to, language: null });
        }
        return false;
      } else if (name === "Table") {
        const start = doc.lineAt(from).from;
        const end = doc.lineAt(to).to;
        // In a quote or list the lines carry more than the table, which the
        // cell editor must not rewrite: it stays as text there.
        if (!/^\s*$/.test(doc.sliceString(start, from))) eachLine(start, end, "cm-md-raw");
        else
          marks.push({ kind: "table", from: start, to: end, source: doc.sliceString(start, end) });
        return false;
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
    if (!open || !close) return;
    const reference = node.getChild("LinkLabel");
    const text = doc.sliceString(open.to, close.from);
    const key = reference ? label(doc.sliceString(reference.from, reference.to)) : "";
    // A bare `[text]` with no definition is not a link to anywhere.
    const href = url
      ? doc.sliceString(url.from, url.to)
      : references.get(key || text.toLowerCase());
    if (href === undefined) return;
    marks.push({ kind: "style", from: open.to, to: close.from, class: "cm-md-link", href });
    marks.push({ kind: "hide", from: open.from, to: open.to });
    marks.push({ kind: "hide", from: close.from, to: node.to });
  }
}

/** What takes no cursor positions: it is stepped over and deleted whole. */
const HIDDEN = new Set<LiveMark["kind"]>([
  "hide",
  "bullet",
  "number",
  "entity",
  "rule",
  "task",
  "image",
  "fence",
  "table",
]);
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
 * At the edge of a table or code block, one key must not take all of it or one
 * of its fences. `undefined` elsewhere; `null` is never returned from here.
 */
function besideBlock(state: EditorState, direction: -1 | 1): TransactionSpec | undefined {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const number = line.number + direction;
  if (head !== (direction < 0 ? line.from : line.to)) return undefined;
  if (number < 1 || number > state.doc.lines) return undefined;
  const next = state.doc.line(number);
  const block = liveMarks(state).find(
    (mark) =>
      (mark.kind === "table" || mark.kind === "fence") &&
      mark.from <= next.from &&
      mark.to >= next.to,
  );
  if (!block) return undefined;
  // An empty line goes; otherwise nothing happens.
  if (line.length > 0) return {};
  return direction < 0
    ? { changes: { from: line.from - 1, to: line.from }, selection: { anchor: line.from - 1 } }
    : { changes: { from: line.from, to: line.to + 1 } };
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
  const beside = besideBlock(state, direction);
  if (beside !== undefined) return beside;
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
 * Keeps the cursor out of the space before a hidden `#`, `>` or list mark: typing there
 * would undo the formatting unseen. Coming from the left edge of the text, it
 * goes to the end of the line above.
 */
const stayAfterPrefix = EditorState.transactionFilter.of((transaction) => {
  const { selection, startState } = transaction;
  if (!selection || transaction.docChanged || !selection.main.empty) return transaction;
  const { head } = selection.main;
  const line = transaction.newDoc.lineAt(head);
  const hidden = prefixLength(line.text);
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
  const list = (action: Parameters<typeof editList>[1]) => (view: EditorView) => {
    if (view.state.readOnly || !formatState(view.state).list) return false;
    const spec = editList(view.state, action);
    if (spec) view.dispatch(spec, { userEvent: "input.format" });
    // In a list the key is ours even where there is nothing to do.
    return true;
  };
  /** A new line after the code block the cursor is in. */
  const leaveBlock = (view: EditorView) => {
    const { head } = view.state.selection.main;
    let node = syntaxTree(view.state).resolveInner(head, -1);
    while (node.parent && node.name !== "FencedCode") node = node.parent;
    if (node.name !== "FencedCode") return false;
    const end = view.state.doc.lineAt(node.to).to;
    view.dispatch({
      changes: { from: end, insert: "\n" },
      selection: { anchor: end + 1 },
      userEvent: "input",
    });
    return true;
  };
  return [
    // Each passes to the ordinary key outside a list.
    { key: "Tab", run: list("indent"), shift: list("outdent") },
    { key: "Alt-ArrowUp", run: list("up") },
    { key: "Alt-ArrowDown", run: list("down") },
    { key: "Mod-Enter", run: leaveBlock },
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
    return other.name === this.name && other.text === this.text;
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

/** The header of a code block (its language), or its foot. */
class FenceWidget extends WidgetType {
  constructor(
    private readonly language: string | null,
    private readonly options: LiveOptions,
  ) {
    super();
  }
  override eq(other: FenceWidget): boolean {
    return other.language === this.language;
  }
  toDOM(view: EditorView): HTMLElement {
    const element = document.createElement("div");
    element.className = this.language === null ? "cm-md-fence-end" : "cm-md-fence";
    if (this.language === null) return element;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = this.language || "Plain text";
    button.title = "Code language";
    button.disabled = view.state.readOnly;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => void this.choose(view, element));
    element.append(button);
    return element;
  }
  private async choose(view: EditorView, element: HTMLElement): Promise<void> {
    const before = view.state.doc;
    const answer = await this.options.ask("Code language (empty for none)", this.language ?? "");
    // Not if the document changed meanwhile.
    if (answer === null || view.state.doc !== before) return;
    const line = view.state.doc.lineAt(view.posAtDOM(element));
    const fence = /^\s*(`{3,}|~{3,})/.exec(line.text)?.[0];
    if (fence === undefined) return;
    view.dispatch({
      changes: {
        from: line.from + fence.length,
        to: line.to,
        insert: answer.replace(/[`\s]/g, ""),
      },
      userEvent: "input.format",
    });
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Asks for the image's address and description again. */
async function editImage(
  view: EditorView,
  element: HTMLElement,
  image: { src: string; alt: string },
  options: LiveOptions,
): Promise<void> {
  const before = view.state.doc;
  const src = await options.ask("Image address (empty removes the image)", image.src);
  if (src === null) return;
  const alt = src === "" ? "" : await options.ask("Image description", image.alt);
  if (view.state.doc !== before) return;
  const from = view.posAtDOM(element);
  let node = syntaxTree(view.state).resolveInner(from, 1);
  while (node.parent && node.name !== "Image") node = node.parent;
  if (node.name !== "Image") return;
  view.dispatch({
    changes: {
      from: node.from,
      to: node.to,
      insert: src === "" ? "" : imageText(alt ?? image.alt, src),
    },
    userEvent: "input.format",
  });
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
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
    image.title = "Click to change";
    image.addEventListener("mousedown", (event) => event.preventDefault());
    image.addEventListener("click", () => {
      if (!view.state.readOnly) void editImage(view, image, this, this.options);
    });
    void this.options.loadImage(this.src).then((source) => {
      if (source === null) return;
      image.addEventListener("load", () => view.requestMeasure());
      image.src = source;
    });
    return image;
  }
}

interface Drawn {
  decorations: DecorationSet;
  /** The stretches the cursor steps over. */
  atomic: DecorationSet;
}

function draw(state: EditorState, options: LiveOptions, cell: () => Extension): Drawn {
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
      case "number":
        return Decoration.replace({
          widget: new TextWidget("span", "cm-md-number", mark.text),
        }).range(mark.from, mark.to);
      case "entity":
        return Decoration.replace({
          widget: new TextWidget("span", "cm-md-entity", mark.text),
        }).range(mark.from, mark.to);
      case "fence":
        return Decoration.replace({
          widget: new FenceWidget(mark.language, options),
          block: true,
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
        return Decoration.replace({
          widget: new TableWidget(mark.source, cell),
          block: true,
        }).range(mark.from, mark.to);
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
  /** A table cell is edited by a live editor of its own. */
  const cell = (): Extension => [
    liveMarkdown(options),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) options.onSelection();
    }),
  ];
  const field = StateField.define<Drawn>({
    create: (state) => draw(state, options, cell),
    update(value, transaction) {
      const redraw =
        transaction.docChanged ||
        transaction.selection !== undefined ||
        transaction.reconfigured ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state);
      return redraw ? draw(transaction.state, options, cell) : value;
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
      // Back in the text: the table cell is done with.
      focus(_event, view) {
        closeCell(view);
        options.onSelection();
      },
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

/** `&amp;` as the character it stands for; `null` if it is none. */
function decodeEntity(entity: string): string | null {
  const element = document.createElement("textarea");
  element.innerHTML = entity;
  return element.value === entity ? null : element.value;
}
