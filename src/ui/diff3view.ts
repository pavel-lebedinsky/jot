// Three files side by side, JetBrains-style: the middle one is the
// reference, and each outer file's differences from it are highlighted in
// both panes. Scrolling one pane keeps the others on matching lines; F7 /
// Shift+F7 step through the differences.

import { GLYPHS } from "./icon";
import {
  EditorSelection,
  type EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { Compartment } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

import type { Diff3Request, Diff3Result } from "../compare";
import { type LineMatch, lineChanges, mapLine, matchLines } from "../core/linediff";
import { button, iconButton, element, type PaneEnvironment, spacer } from "./diffview";

const setHighlights = StateEffect.define<DecorationSet>();

const highlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => {
    for (const effect of tr.effects) if (effect.is(setHighlights)) return effect.value;
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

type Style = "change" | "conflict";

export function showDiff3(
  host: HTMLElement,
  request: Diff3Request,
  env: PaneEnvironment,
): Promise<Diff3Result> {
  return new Promise((resolve) => {
    const status = element("span", "compare-status");
    const toolbar = element("div", "compare-toolbar");
    const title = element("span", "compare-title");
    title.textContent = request.title;
    const previous = iconButton(GLYPHS.up, "Previous difference (⇧F7)", () => go(-1));
    const next = iconButton(GLYPHS.downward, "Next difference (F7)", () => go(1));
    const close = button("Close", "Close (Esc)", () => finish());
    close.classList.add("compare-primary");
    toolbar.append(title, status, previous, next, spacer(), close);

    const panes = element("div", "merge-panes");
    host.replaceChildren(toolbar, panes);

    const language = new Compartment();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const views = request.panes.map((side) => {
      const column = element("div", "merge-pane");
      const header = element("div", "compare-pane-title");
      header.textContent = side.title + (side.editable ? "" : " (read-only)");
      header.title = side.title;
      const parent = element("div", "merge-editor");
      column.append(header, parent);
      panes.append(column);
      return new EditorView({
        parent,
        doc: side.text,
        extensions: [
          env.paneExtensions(side.editable),
          language.of([]),
          highlights,
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            if (timer !== null) clearTimeout(timer);
            timer = setTimeout(recompute, 150);
          }),
        ],
      });
    });
    const [left, middle, right] = views as [EditorView, EditorView, EditorView];
    void env.languageFor(request.fileName).then((support) => {
      for (const view of views) view.dispatch({ effects: language.reconfigure(support) });
    });

    // ------------------------------------------------------- differences --

    /** Matches between the middle and each outer pane, for scrolling. */
    let leftMatches: LineMatch[] = [];
    let rightMatches: LineMatch[] = [];
    /** Where each difference starts in the middle pane, for F7. */
    let starts: number[] = [];

    function recompute(): void {
      timer = null;
      const [a, b, c] = views.map((view) => view.state.doc.toString()) as [string, string, string];
      const toLeft = lineChanges(b, a);
      const toRight = lineChanges(b, c);
      leftMatches = matchLines(b.split("\n"), a.split("\n"));
      rightMatches = matchLines(b.split("\n"), c.split("\n"));

      const middleRanges = [
        ...toLeft.map((change) => ({ from: change.fromA, to: change.toA, side: "left" })),
        ...toRight.map((change) => ({ from: change.fromA, to: change.toA, side: "right" })),
      ];
      left.dispatch({
        effects: setHighlights.of(
          decorate(
            left.state,
            toLeft.map((c) => ({ from: c.fromB, to: c.toB, style: "change" })),
          ),
        ),
      });
      right.dispatch({
        effects: setHighlights.of(
          decorate(
            right.state,
            toRight.map((c) => ({ from: c.fromB, to: c.toB, style: "change" })),
          ),
        ),
      });
      // Lines that differ from both outer files stand out.
      middle.dispatch({
        effects: setHighlights.of(
          decorate(
            middle.state,
            middleRanges.map((range) => ({
              ...range,
              style: middleRanges.some(
                (other) =>
                  other.side !== range.side && other.from < range.to && range.from < other.to,
              )
                ? "conflict"
                : "change",
            })),
          ),
        ),
      });
      starts = [...new Set(middleRanges.map((range) => range.from))].sort((x, y) => x - y);
      const count = toLeft.length + toRight.length;
      status.textContent =
        count === 0
          ? "Contents are identical"
          : `${toLeft.length} difference${toLeft.length === 1 ? "" : "s"} on the left, ${toRight.length} on the right`;
      previous.disabled = next.disabled = count === 0;
    }
    recompute();

    // ------------------------------------------------------- navigation --

    function go(direction: 1 | -1): void {
      if (starts.length === 0) return;
      const cursor = middle.state.selection.main.head;
      const target =
        direction === 1
          ? (starts.find((start) => start > cursor) ?? starts[0])
          : ([...starts].reverse().find((start) => start < cursor) ?? starts.at(-1));
      if (target === undefined) return;
      middle.dispatch({
        selection: EditorSelection.cursor(target),
        effects: EditorView.scrollIntoView(target, { y: "center" }),
      });
      middle.focus();
    }

    /** Line `line` of `source` in `target`, going through the middle pane. */
    function lineIn(source: EditorView, target: EditorView, line: number): number {
      const toMiddle = (view: EditorView, at: number) =>
        view === middle ? at : mapLine(view === left ? leftMatches : rightMatches, at, "b");
      const fromMiddle = (view: EditorView, at: number) =>
        view === middle ? at : mapLine(view === left ? leftMatches : rightMatches, at, "a");
      return fromMiddle(target, toMiddle(source, line));
    }

    let syncing = false;
    function syncFrom(source: EditorView): void {
      if (syncing) return;
      syncing = true;
      const top = Math.max(0, source.scrollDOM.scrollTop - source.documentPadding.top);
      const block = source.lineBlockAtHeight(top);
      const fraction = block.height > 0 ? (top - block.top) / block.height : 0;
      const line = source.state.doc.lineAt(block.from).number - 1;
      for (const target of views) {
        if (target === source) continue;
        const targetLine = Math.min(lineIn(source, target, line), target.state.doc.lines - 1);
        const targetBlock = target.lineBlockAt(target.state.doc.line(targetLine + 1).from);
        target.scrollDOM.scrollTop =
          targetBlock.top + target.documentPadding.top + fraction * targetBlock.height;
      }
      requestAnimationFrame(() => (syncing = false));
    }
    for (const view of views) {
      view.scrollDOM.addEventListener("scroll", () => syncFrom(view), { passive: true });
    }

    // ----------------------------------------------------------- finish --

    function onKey(event: KeyboardEvent): void {
      if (event.key === "F7") {
        event.preventDefault();
        go(event.shiftKey ? -1 : 1);
      } else if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        finish();
      }
    }
    host.addEventListener("keydown", onKey);

    function finish(): void {
      if (timer !== null) clearTimeout(timer);
      host.removeEventListener("keydown", onKey);
      const texts = views.map((view) => view.state.doc.toString()) as Diff3Result;
      for (const view of views) view.destroy();
      host.replaceChildren();
      resolve(texts);
    }

    middle.focus();
  });
}

/** Line highlights for character ranges; an empty range marks the gap where lines are missing. */
function decorate(
  state: EditorState,
  ranges: { from: number; to: number; style: Style }[],
): DecorationSet {
  const marks: { at: number; className: string }[] = [];
  for (const { from, to, style } of ranges) {
    if (from >= to) {
      const line = state.doc.lineAt(Math.min(from, state.doc.length));
      marks.push({ at: line.from, className: `cm-merge-gap cm-merge-${style}-gap` });
      continue;
    }
    for (let pos = from; pos < to && pos <= state.doc.length;) {
      const line = state.doc.lineAt(pos);
      marks.push({ at: line.from, className: `cm-merge-${style}` });
      pos = line.to + 1;
    }
  }
  marks.sort((a, b) => a.at - b.at);
  const builder = new RangeSetBuilder<Decoration>();
  let last = -1;
  for (const mark of marks) {
    // One highlight per line.
    if (mark.at === last) continue;
    builder.add(mark.at, mark.at, Decoration.line({ class: mark.className }));
    last = mark.at;
  }
  return builder.finish();
}
