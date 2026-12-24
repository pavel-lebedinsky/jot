// CodeMirror wrapper. One EditorView is shared by all tabs; each tab keeps
// its own EditorState so undo history, selection and language survive
// switching tabs, and remembers its scroll position separately because
// scrolling belongs to the view, not the state.

import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
  indentWithTab,
  redo,
  selectAll,
  undo,
} from "@codemirror/commands";
import {
  bracketMatching,
  ensureSyntaxTree,
  defaultHighlightStyle,
  foldGutter,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
} from "@codemirror/search";
import {
  Annotation,
  type ChangeSpec,
  Compartment,
  EditorSelection,
  EditorState,
  Transaction,
  type Extension,
  type StateEffect,
  type TransactionSpec,
  ChangeSet,
} from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";

import { DEFAULT_SETTINGS, type Settings } from "../core/settings";
import { textSize } from "../core/zoom";
import { liveMarkdown, type LiveOptions } from "./livemarkdown";
import { minimap } from "./minimap";
import { hasSymbols, symbolAt, symbolsOf } from "../core/symbols";
import { findAndReplace } from "./searchpanel";
import { type HexTarget, HexView } from "./hexview";
import { editorKeys } from "./editorkeys";
import { editingView } from "./livetable";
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
import { blameMarkers } from "./blamegutter";
import { followHistory, undoShared } from "./sharedhistory";
import { changeBase, changeMarkers, goToChange } from "./changegutter";
import { detectLineEnding, diffRange, normalizeNewlines, type LineEnding } from "../core/text";
import { WheelZoom } from "../core/wheel-zoom";
import type { Blame, ViewState } from "../core/types";
import type {
  EditorPort,
  FormatAction,
  FormatState,
  Location,
  StatusInfo,
  SymbolList,
  TextRange,
} from "../ports";
import type { SettingsTarget } from "../preferences";

export interface EditorCallbacks {
  /** The user changed the text of tab `id`. */
  onTextChanged(id: string): void;
  /** The cursor, selection or scroll position of tab `id` changed. */
  onViewChanged(id: string): void;
  /** Any change made here to the text of `id`, for a second view of it. */
  onEdit?(id: string, changes: ChangeSet, userEvent: string | undefined): void;
  /** Undo or redo asked of a second view, which keeps no history. */
  onHistory?(id: string, redo: boolean): void;
  /** Cmd + scroll wheel: change the font size by `steps` (positive enlarges). */
  onZoom(steps: number): void;
  /** For live Markdown: following links and loading images. */
  markdown: LiveOptions;
  /** Show Diff in a change marker's popup. */
  onShowChanges(): void;
  /** Blame the text of tab `id`; `null` if there is nothing to show. */
  onBlameRequest(id: string, text: string): Promise<Blame | null>;
  /** A commit was clicked in the blame gutter. */
  onShowCommit(hash: string): void;
}

/** Cmd on macOS, Ctrl elsewhere: the usual modifier for zooming with the wheel. */
const isMac = navigator.userAgent.includes("Mac");
function isZoomModifier(event: WheelEvent): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}

/**
 * Shared by every editor, so that a tab's state keeps answering to settings
 * after it moves from one editor to another.
 */
const compartments = {
  language: new Compartment(),
  theme: new Compartment(),
  gutters: new Compartment(),
  wrapping: new Compartment(),
  minimap: new Compartment(),
  indentation: new Compartment(),
  blame: new Compartment(),
  live: new Compartment(),
  keys: new Compartment(),
  history: new Compartment(),
};

/** A tab taken out of an editor, to be put into another. */
export type DetachedDoc = Readonly<Doc>;

interface Doc {
  /** What the language is picked by. */
  fileName: string | null;
  state: EditorState;
  /** Line ending of the file, restored when the text is read back. */
  lineEnding: LineEnding;
  /** Text offset of the first visible line while the tab is in the background. */
  scrollAnchor: number | null;
  languageName: string | null;
  readOnly: boolean;
  live: boolean;
  /** Edited as bytes in the hex editor; the CodeMirror view does not hold it. */
  binary: boolean;
}

/** How long reading a file for its symbols may hold up the window. */
const SYMBOLS_BUDGET_MS = 500;

/** Marks changes that came from disk rather than from the user. */
const fromDisk = Annotation.define<boolean>();
/** A change made in the other view of the same document. */
const mirrored = Annotation.define<boolean>();

const layout = EditorView.theme({
  "&": { height: "100%" },
  ".cm-scroller": {
    fontFamily: "var(--editor-font)",
    fontSize: "var(--editor-font-size)",
    lineHeight: "var(--editor-line-height)",
  },
});

/** Everything except the settings-dependent parts, which live in compartments. */
const essentials: Extension = [
  highlightSpecialChars(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  findAndReplace(),
  layout,
];

export class EditorHost implements Omit<EditorPort, "arrange" | "link">, SettingsTarget {
  private readonly view: EditorView;
  private readonly docs = new Map<string, Doc>();
  private activeId: string | null = null;
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private readonly darkMode = window.matchMedia("(prefers-color-scheme: dark)");

  private zoomSteps = 0;
  private blameOn = false;
  private readonly hex: HexView;
  private readonly root: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly callbacks: EditorCallbacks,
  ) {
    this.root = root;
    this.view = new EditorView({ parent: root });
    this.hex = new HexView(root, () => {
      if (this.activeId !== null) this.callbacks.onViewChanged(this.activeId);
    });
    this.view.scrollDOM.addEventListener(
      "scroll",
      () => {
        if (this.activeId !== null) this.callbacks.onViewChanged(this.activeId);
      },
      { passive: true },
    );
    this.darkMode.addEventListener("change", () => {
      this.reconfigureAll([compartments.theme.reconfigure(this.themeExtension())]);
    });

    const wheelZoom = new WheelZoom();
    root.addEventListener(
      "wheel",
      (event) => {
        if (!isZoomModifier(event)) return;
        // Zoom instead of scrolling.
        event.preventDefault();
        const steps = wheelZoom.feed(event.deltaY, event.deltaMode, event.timeStamp);
        if (steps !== 0) this.callbacks.onZoom(steps);
      },
      { passive: false },
    );
  }

  // ------------------------------------------------------------ settings --

  applySettings(settings: Readonly<Settings>): void {
    this.settings = { ...settings };
    // On the document root so diff and merge panes use the same font.
    const style = document.documentElement.style;
    style.setProperty("--editor-font-size", `${textSize(settings.fontSize, this.zoomSteps)}px`);
    style.setProperty("--editor-line-height", String(settings.lineHeight));
    if (settings.fontFamily) style.setProperty("--editor-font", settings.fontFamily);
    else style.removeProperty("--editor-font");

    this.reconfigureAll(this.settingsEffects());
    this.view.requestMeasure();
    if (this.activeId !== null) this.callbacks.onViewChanged(this.activeId);
  }

  /** What the current settings make of a tab's configuration. */
  private settingsEffects(): StateEffect<unknown>[] {
    return [
      compartments.theme.reconfigure(this.themeExtension()),
      compartments.gutters.reconfigure(this.guttersExtension()),
      compartments.wrapping.reconfigure(this.wrappingExtension()),
      compartments.minimap.reconfigure(this.minimapExtension()),
      compartments.indentation.reconfigure(this.indentationExtension()),
      compartments.keys.reconfigure(this.keysExtension()),
    ];
  }

  setZoom(steps: number): void {
    this.zoomSteps = steps;
    const size = textSize(this.settings.fontSize, steps);
    document.documentElement.style.setProperty("--editor-font-size", `${size}px`);
    this.view.requestMeasure();
  }

  format(action: FormatAction): void {
    if (this.activeId === null || this.activeBinary !== null) return;
    if (this.view.state.readOnly) return;
    const target = editingView(this.view);
    const inCell = target !== this.view;
    const { state } = target;
    let spec: TransactionSpec | null = null;
    if (action.kind === "inline") spec = toggleInline(state, action.style);
    else if (action.kind === "link") spec = setLink(state, action.url);
    else if (action.kind === "image") {
      spec = state.replaceSelection(imageText(action.alt, action.src));
    } else if (!inCell) {
      // A cell takes no paragraphs, lists or blocks.
      spec =
        action.kind === "block"
          ? setBlock(state, action.style)
          : action.kind === "list"
            ? editList(state, action.action)
            : insertBlock(state, action.what);
    }
    if (spec) target.dispatch(spec, { userEvent: "input.format" });
    target.focus();
  }

  formatState(): FormatState | null {
    if (this.activeId === null || this.activeBinary !== null) return null;
    const target = editingView(this.view);
    return { ...formatState(target.state), cell: target !== this.view };
  }

  linkUrl(): string {
    return this.activeId === null ? "" : linkAt(editingView(this.view).state).url;
  }

  setLive(id: string, live: boolean): void {
    const doc = this.docs.get(id);
    if (!doc || doc.binary || doc.live === live) return;
    doc.live = live;
    this.applyTransaction(id, {
      effects: compartments.live.reconfigure(live ? liveMarkdown(this.callbacks.markdown) : []),
    });
  }

  private themeExtension(): Extension {
    const dark =
      this.settings.theme === "dark" || (this.settings.theme === "system" && this.darkMode.matches);
    return dark ? oneDark : [];
  }

  private guttersExtension(): Extension {
    return this.settings.lineNumbers
      ? [lineNumbers(), foldGutter(), highlightActiveLineGutter()]
      : [];
  }

  private minimapExtension(): Extension {
    return this.settings.minimap ? minimap() : [];
  }

  private keysExtension(): Extension {
    return editorKeys(this.settings.keymap, this.settings.keys);
  }

  private wrappingExtension(): Extension {
    return this.settings.wordWrap ? EditorView.lineWrapping : [];
  }

  private indentationExtension(): Extension {
    const { tabSize, insertSpaces } = this.settings;
    return [
      EditorState.tabSize.of(tabSize),
      indentUnit.of(insertSpaces ? " ".repeat(tabSize) : "\t"),
    ];
  }

  // ---------------------------------------------------------------- tabs --

  open(
    id: string,
    content: string,
    fileName: string | null,
    view: ViewState | null,
    readOnly = false,
    binary = false,
  ): void {
    if (binary) {
      this.openBinary(id, content, view);
      return;
    }
    let state = EditorState.create({
      doc: content,
      extensions: [
        compartments.live.of([]),
        this.extensionsFor(id),
        // Still focusable, so the text can be selected, searched and copied.
        readOnly
          ? [
              EditorState.readOnly.of(true),
              EditorView.editable.of(false),
              EditorView.contentAttributes.of({ tabindex: "0" }),
            ]
          : [],
      ],
    });
    const clamp = (pos: number) => Math.max(0, Math.min(pos, state.doc.length));
    const selection = view?.selection ?? null;
    if (selection !== null) {
      state = state.update({
        selection: EditorSelection.single(clamp(selection.anchor), clamp(selection.head)),
      }).state;
    }
    const scrollAnchor = view?.scrollAnchor ?? null;
    this.docs.set(id, {
      state,
      fileName,
      lineEnding: detectLineEnding(content),
      scrollAnchor: scrollAnchor === null ? null : clamp(scrollAnchor),
      languageName: null,
      readOnly,
      live: false,
      binary: false,
    });
    void this.loadLanguage(id, fileName);
  }

  /** Bytes are kept in a state of their own, with `\n` the only separator. */
  private openBinary(id: string, content: string, view: ViewState | null): void {
    let state = EditorState.create({
      doc: content,
      extensions: [history(), EditorState.lineSeparator.of("\n")],
    });
    const clamp = (pos: number) => Math.max(0, Math.min(pos, state.doc.length));
    const selection = view?.selection ?? null;
    if (selection !== null) {
      state = state.update({
        selection: EditorSelection.single(clamp(selection.anchor), clamp(selection.head)),
      }).state;
    }
    this.docs.set(id, {
      state,
      fileName: null,
      lineEnding: "\n",
      scrollAnchor: clamp(view?.scrollAnchor ?? 0),
      languageName: null,
      readOnly: false,
      live: false,
      binary: true,
    });
  }

  /** What the hex editor edits: the tab's state, changed as the view would. */
  private hexTarget(id: string): HexTarget & { apply(transaction: Transaction): void } {
    const doc = this.doc(id);
    const apply = (transaction: Transaction) => {
      doc.state = transaction.state;
      if (transaction.docChanged) this.callbacks.onTextChanged(id);
      else this.callbacks.onViewChanged(id);
      this.hex.draw();
    };
    return {
      get state() {
        return doc.state;
      },
      dispatch: (spec) => apply(doc.state.update(spec)),
      apply,
    };
  }

  /** The tab on screen, if it is in the hex editor. */
  private get activeBinary(): string | null {
    return this.activeId !== null && this.docs.get(this.activeId)?.binary ? this.activeId : null;
  }

  /** `focus` is false to fill a pane without moving the keyboard there. */
  show(id: string, focus = true): void {
    const doc = this.doc(id);
    this.stashActive();
    this.activeId = id;
    this.root.classList.toggle("hex-shown", doc.binary);
    if (doc.binary) {
      this.view.setState(EditorState.create({ doc: "" }));
      this.hex.show(this.hexTarget(id), doc.scrollAnchor ?? 0);
      return;
    }
    this.hex.hide();
    this.view.setState(doc.state);
    // Put the tab's saved top line back at the top; a tab never scrolled
    // just keeps its cursor visible.
    const scroll =
      doc.scrollAnchor === null
        ? EditorView.scrollIntoView(doc.state.selection.main.head, { y: "center" })
        : EditorView.scrollIntoView(doc.scrollAnchor, { y: "start", yMargin: 0 });
    this.view.dispatch({ effects: scroll });
    if (focus) this.view.focus();
  }

  close(id: string): void {
    if (this.activeBinary === id) {
      this.hex.hide();
      this.root.classList.remove("hex-shown");
    }
    this.docs.delete(id);
    if (this.activeId === id) this.activeId = null;
  }

  /** Takes a tab out, with its text, history, cursor and scroll position. */
  detach(id: string): DetachedDoc {
    if (id === this.activeId) this.stashActive();
    const doc = this.doc(id);
    this.close(id);
    if (this.activeId === null) this.view.setState(EditorState.create({ doc: "" }));
    return doc;
  }

  /** Puts in a tab detached from another editor. It is not shown yet. */
  attach(id: string, detached: DetachedDoc): void {
    const doc = { ...detached };
    this.docs.set(id, doc);
    if (doc.binary) return;
    this.applyTransaction(id, {
      effects: [...this.settingsEffects(), compartments.blame.reconfigure(this.blameExtension(id))],
    });
    // A language still loading would have gone to the editor the tab left.
    if (doc.languageName === null) void this.loadLanguage(id, doc.fileName);
  }

  // ------------------------------------------------- two views of one text --

  /** Makes `id` a second view: the same line endings, the history elsewhere. */
  follow(id: string, lineEnding: LineEnding): void {
    this.doc(id).lineEnding = lineEnding;
    this.applyTransaction(id, {
      effects: compartments.history.reconfigure(
        followHistory((again) => this.callbacks.onHistory?.(id, again)),
      ),
    });
  }

  lineEndingOf(id: string): LineEnding {
    return this.doc(id).lineEnding;
  }

  /** Applies a change made in the other view of this document. */
  applyMirrored(id: string, changes: ChangeSet, userEvent: string | undefined): void {
    this.applyTransaction(id, {
      changes,
      annotations: [
        mirrored.of(true),
        ...(userEvent === undefined ? [] : [Transaction.userEvent.of(userEvent)]),
      ],
    });
    // Not through the listener, which leaves these alone, when off screen.
    if (id !== this.activeId) this.callbacks.onViewChanged(id);
  }

  /** The undo history of `id`, to hand to its other view. */
  historyOf(id: string): unknown {
    return this.stateOf(id).field(historyField, false);
  }

  /** Turns a second view into the only one, with the history of the first. */
  adopt(id: string, past: unknown): void {
    this.applyTransaction(id, {
      effects: compartments.history.reconfigure([
        history(),
        ...(past === undefined ? [] : [historyField.init(() => past)]),
      ]),
    });
  }

  /** Undoes or redoes tab `id`, on screen or not. */
  runHistory(id: string, again: boolean): void {
    const command = again ? redo : undo;
    if (id === this.activeId) {
      command(this.view);
      return;
    }
    const doc = this.doc(id);
    command({
      state: doc.state,
      dispatch: (transaction) => {
        this.updateHidden(id, doc, transaction);
        this.callbacks.onTextChanged(id);
      },
    });
  }

  getTextStart(id: string, length: number): string {
    const { lineEnding } = this.doc(id);
    const { doc } = this.stateOf(id);
    return doc.sliceString(0, Math.min(length, doc.length), lineEnding);
  }

  getText(id: string): string {
    const { lineEnding } = this.doc(id);
    const { doc } = this.stateOf(id);
    return doc.sliceString(0, doc.length, lineEnding);
  }

  getViewState(id: string): ViewState {
    if (!this.docs.has(id)) return { selection: null, scrollAnchor: null };
    const { anchor, head } = this.stateOf(id).selection.main;
    const onScreen = () => (this.doc(id).binary ? this.hex.topOffset : this.topVisiblePos());
    const scrollAnchor = id === this.activeId ? onScreen() : this.doc(id).scrollAnchor;
    return { selection: { anchor, head }, scrollAnchor };
  }

  setFileName(id: string, fileName: string): void {
    if (this.doc(id).binary) return;
    this.doc(id).fileName = fileName;
    void this.loadLanguage(id, fileName);
  }

  replaceText(id: string, content: string): void {
    const doc = this.doc(id);
    if (doc.readOnly) return;
    if (!doc.binary) doc.lineEnding = detectLineEnding(content);
    const current = this.stateOf(id);
    const change = diffRange(current.sliceDoc(0, current.doc.length), this.inDocument(id, content));
    if (change === null) return;
    this.applyTransaction(id, {
      changes: change,
      annotations: [fromDisk.of(true), Transaction.addToHistory.of(true)],
    });
  }

  editText(id: string, content: string): void {
    const state = this.stateOf(id);
    const change = diffRange(state.sliceDoc(0, state.doc.length), this.inDocument(id, content));
    if (change !== null) this.userEdit(id, change);
  }

  replaceRange(id: string, from: number, to: number, text: string): void {
    const length = this.stateOf(id).doc.length;
    if (from < 0 || to > length || from > to) return;
    this.userEdit(id, { from, to, insert: this.inDocument(id, text) });
  }

  private inDocument(id: string, text: string): string {
    return this.doc(id).binary ? text : normalizeNewlines(text);
  }

  getSelection(id: string): TextRange | null {
    const state = this.stateOf(id);
    const { from, to } = state.selection.main;
    return from === to ? null : { from, to, text: state.doc.sliceString(from, to) };
  }

  /** Shows no tab: the window's last tab was closed and it has a folder. */
  clear(): void {
    this.stashActive();
    this.activeId = null;
    this.hex.hide();
    this.root.classList.remove("hex-shown");
    this.view.setState(EditorState.create({ doc: "" }));
  }

  selectAll(): void {
    if (this.activeId === null) return;
    if (this.activeBinary !== null) {
      this.hex.selectAll();
      return;
    }
    selectAll(this.view);
    this.view.focus();
  }

  /** Changes a tab's text as the user would, marking it unsaved. */
  private userEdit(id: string, changes: ChangeSpec): void {
    if (this.doc(id).readOnly) return;
    if (id === this.activeId && !this.doc(id).binary) {
      this.view.dispatch({ changes, userEvent: "input.compare" });
      return;
    }
    // A background tab has no view to report the change, so do it here.
    const doc = this.doc(id);
    this.updateHidden(id, doc, doc.state.update({ changes, userEvent: "input.compare" }));
    this.callbacks.onTextChanged(id);
    if (id === this.activeId) this.hex.draw();
  }

  /**
   * Editor settings for the panes of the diff and merge views: the same
   * theme, font, line numbers and indentation as the editor itself.
   */
  paneExtensions(editable: boolean): Extension[] {
    return [
      lineNumbers(),
      highlightSpecialChars(),
      drawSelection(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      layout,
      this.themeExtension(),
      this.wrappingExtension(),
      this.indentationExtension(),
      EditorState.readOnly.of(!editable),
      EditorView.editable.of(editable),
      editable
        ? [
            history(),
            keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          ]
        : keymap.of(searchKeymap),
      findAndReplace(),
    ];
  }

  /** Syntax highlighting for `fileName`, loaded on demand. */
  async languageFor(fileName: string | null): Promise<Extension> {
    const description =
      fileName === null ? null : LanguageDescription.matchFilename(languages, fileName);
    try {
      return description ? await description.load() : [];
    } catch (error) {
      console.warn(`cannot load language for ${fileName ?? "untitled"}`, error);
      return [];
    }
  }

  reveal(id: string, location: Location): void {
    if (id !== this.activeId) this.show(id);
    if (this.activeBinary !== null) return;
    const { doc } = this.view.state;
    const line = doc.line(Math.max(1, Math.min(location.line, doc.lines)));
    const from = Math.min(line.from + location.column, line.to);
    const to = Math.min(from + location.length, line.to);
    this.view.dispatch({
      selection: EditorSelection.single(from, to),
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    this.view.focus();
  }

  getStatus(id: string): StatusInfo | null {
    const doc = this.docs.get(id);
    if (!doc) return null;
    const state = this.stateOf(id);
    const main = state.selection.main;
    const line = state.doc.lineAt(main.head);
    const { tabSize, insertSpaces } = this.settings;
    const hex = doc.binary
      ? { offset: main.head, length: state.doc.length, insert: this.hex.insertMode }
      : undefined;
    return {
      ...(hex && { hex }),
      line: line.number,
      column: main.head - line.from + 1,
      selections: state.selection.ranges.length,
      selectedChars: state.selection.ranges.reduce((sum, range) => sum + range.to - range.from, 0),
      language: doc.languageName,
      lineEnding: doc.lineEnding === "\r\n" ? "CRLF" : "LF",
      indent: insertSpaces ? `Spaces: ${tabSize}` : `Tab Size: ${tabSize}`,
    };
  }

  // ------------------------------------------------------------ commands --

  setChangeBase(id: string, base: string | null): void {
    if (this.docs.get(id)?.binary !== false) return;
    this.applyTransaction(id, {
      effects: changeBase(base === null ? null : normalizeNewlines(base)),
    });
  }

  /** Shows or hides the blame gutter in every tab. */
  setBlame(on: boolean): void {
    this.blameOn = on;
    for (const [id, doc] of this.docs) {
      if (doc.binary) continue;
      this.applyTransaction(id, {
        effects: compartments.blame.reconfigure(this.blameExtension(id)),
      });
    }
  }

  toggleBlame(): void {
    this.setBlame(!this.blameOn);
  }

  goToChange(direction: 1 | -1): void {
    if (this.activeId !== null && this.activeBinary === null) goToChange(this.view, direction);
  }

  // With no tab shown (an empty folder window) there is nothing to act on.

  undo(): void {
    this.history(undo);
  }

  redo(): void {
    this.history(redo);
  }

  private history(command: typeof undo): void {
    const binary = this.activeBinary;
    if (binary !== null) {
      const target = this.hexTarget(binary);
      command({ state: target.state, dispatch: (transaction) => target.apply(transaction) });
    } else if (this.activeId !== null) {
      undoShared(this.view, command === redo);
    }
  }

  find(): void {
    if (this.activeBinary !== null) this.hex.focusFind();
    else if (this.activeId !== null) openSearchPanel(this.view);
  }

  goToLine(): void {
    if (this.activeBinary !== null) this.hex.focusGoTo();
    else if (this.activeId !== null) gotoLine(this.view);
  }

  symbols(): SymbolList | null {
    if (this.activeId === null || this.activeBinary !== null) return null;
    const language = this.doc(this.activeId).languageName;
    if (language === null || !hasSymbols(language)) return null;
    const { state } = this.view;
    const tree = ensureSyntaxTree(state, state.doc.length, SYMBOLS_BUDGET_MS);
    const found = symbolsOf(
      tree ?? syntaxTree(state),
      (from, to) => state.sliceDoc(from, to),
      language,
    );
    return {
      symbols: found.map(({ name, kind, depth, from, to }) => {
        const line = state.doc.lineAt(from);
        const length = to - from;
        return { name, kind, depth, line: line.number, column: from - line.from, length };
      }),
      current: symbolAt(found, state.selection.main.head),
      partial: tree === null,
    };
  }

  focus(): void {
    if (this.activeBinary !== null) this.hex.focus();
    else this.view.focus();
  }

  // ------------------------------------------------------------ internal --

  private extensionsFor(id: string): Extension[] {
    return [
      essentials,
      compartments.keys.of(this.keysExtension()),
      compartments.gutters.of(this.guttersExtension()),
      changeMarkers({ showDiff: () => this.callbacks.onShowChanges() }),
      compartments.blame.of(this.blameExtension(id)),
      compartments.wrapping.of(this.wrappingExtension()),
      compartments.minimap.of(this.minimapExtension()),
      compartments.indentation.of(this.indentationExtension()),
      compartments.history.of(history()),
      compartments.language.of([]),
      compartments.theme.of(this.themeExtension()),
      EditorView.updateListener.of((update) => {
        for (const transaction of update.transactions) this.report(id, transaction);
        const external = update.transactions.some(
          (tr) => tr.annotation(fromDisk) === true || tr.annotation(mirrored) === true,
        );
        if (update.docChanged && !external) this.callbacks.onTextChanged(id);
        else if (update.docChanged || update.selectionSet) this.callbacks.onViewChanged(id);
      }),
    ];
  }

  private async loadLanguage(id: string, fileName: string | null): Promise<void> {
    const description =
      fileName === null ? null : LanguageDescription.matchFilename(languages, fileName);
    const support = await this.languageFor(fileName);
    const doc = this.docs.get(id);
    if (!doc) return;
    doc.languageName = description?.name ?? null;
    this.applyTransaction(id, { effects: compartments.language.reconfigure(support) });
    if (id === this.activeId) this.callbacks.onViewChanged(id);
  }

  /** Applies a transaction to a tab whether or not it is the one on screen. */
  private applyTransaction(id: string, spec: TransactionSpec): void {
    if (id === this.activeId && !this.docs.get(id)?.binary) {
      this.view.dispatch(spec);
      return;
    }
    const doc = this.docs.get(id);
    if (doc) this.updateHidden(id, doc, doc.state.update(spec));
  }

  /** A change to a tab that is not on screen, which no view will report. */
  private updateHidden(id: string, doc: Doc, transaction: Transaction): void {
    doc.state = transaction.state;
    // The line to reopen at moves with the text, and stays inside it.
    if (doc.scrollAnchor !== null) {
      doc.scrollAnchor = transaction.changes.mapPos(doc.scrollAnchor);
    }
    this.report(id, transaction);
  }

  private report(id: string, transaction: Transaction): void {
    if (!transaction.docChanged || transaction.annotation(mirrored) === true) return;
    const userEvent = transaction.annotation(Transaction.userEvent);
    this.callbacks.onEdit?.(id, transaction.changes, userEvent);
  }

  private blameExtension(id: string): Extension {
    if (!this.blameOn) return [];
    return blameMarkers({
      load: (text) => this.callbacks.onBlameRequest(id, text),
      show: (hash) => this.callbacks.onShowCommit(hash),
    });
  }

  /** Applies effects to every tab, on screen or not. */
  private reconfigureAll(effects: StateEffect<unknown>[]): void {
    // The view only holds tab states, so updating every tab covers it.
    for (const [id, doc] of this.docs) {
      if (!doc.binary) this.applyTransaction(id, { effects });
    }
  }

  private stashActive(): void {
    const active = this.activeId === null ? undefined : this.docs.get(this.activeId);
    if (!active) return;
    if (active.binary) {
      active.scrollAnchor = this.hex.topOffset;
      return;
    }
    active.state = this.view.state;
    active.scrollAnchor = this.topVisiblePos();
  }

  /**
   * Text offset of the first line at least half visible at the top of the
   * viewport. Ignoring a sliver of the line above keeps save-and-restore
   * stable instead of creeping up a line on every restart.
   */
  private topVisiblePos(): number {
    const top = this.view.scrollDOM.scrollTop - this.view.documentPadding.top;
    const probe = Math.max(0, top) + this.view.defaultLineHeight / 2;
    return this.view.lineBlockAtHeight(probe).from;
  }

  private stateOf(id: string): EditorState {
    const doc = this.docs.get(id);
    return id === this.activeId && !doc?.binary ? this.view.state : this.doc(id).state;
  }

  private doc(id: string): Doc {
    const doc = this.docs.get(id);
    if (!doc) throw new Error(`no editor document for tab ${id}`);
    return doc;
  }
}
