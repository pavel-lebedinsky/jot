// Three-way merge, JetBrains-style: yours | result | theirs. Changes made on
// one side only are applied to the result automatically; conflicts are
// highlighted and resolved with » / « (take a side; taking the other side
// too appends it) or ✕ (keep the result as it is), or by editing the result.

import { GLYPHS } from "./icon";
import {
  Annotation,
  Compartment,
  EditorSelection,
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter } from "@codemirror/view";

import type { MergeOutcome, MergeRequest } from "../compare";
import {
  autoMerge,
  type ChunkKind,
  type LineRange,
  merge3,
  type MergeChunk,
  slice,
  splitLines,
} from "../core/merge3";
import { button, iconButton, element, type PaneEnvironment, spacer } from "./diffview";

export interface MergeEnvironment extends PaneEnvironment {
  confirm(message: string, okLabel: string): Promise<boolean>;
}

type Side = "local" | "remote";

/** A chunk's place in the result, kept up to date as the result is edited. */
interface Tracked {
  kind: ChunkKind;
  from: number;
  to: number;
  resolved: boolean;
  applied: Side[];
}

const resolve = StateEffect.define<{ index: number; applied?: Side }>();
/** Marks result changes made by the buttons rather than by typing. */
const fromAction = Annotation.define<boolean>();
/** Tells the side panes to redraw their highlights and buttons. */
const refresh = StateEffect.define();

/** Lines joined with a line break after each one: every chunk is whole lines. */
const block = (lines: readonly string[]) => lines.map((line) => `${line}\n`).join("");

/** Offset of 0-based line `index` in `state` (the end for one past the last line). */
function lineOffset(state: EditorState, index: number): number {
  return state.doc.line(Math.min(index + 1, state.doc.lines)).from;
}

export function showMerge(
  host: HTMLElement,
  request: MergeRequest,
  env: MergeEnvironment,
): Promise<MergeOutcome> {
  return new Promise((done) => {
    const base = splitLines(request.base);
    const local = splitLines(request.local.text);
    const remote = splitLines(request.remote.text);
    const finalNewline = local.finalNewline || remote.finalNewline;
    const chunks = merge3(base.lines, local.lines, remote.lines);
    const merged = autoMerge(chunks, base.lines, local.lines, remote.lines);
    const totalConflicts = merged.conflicts;
    const autoApplied = chunks.filter((c) => c.kind !== "same" && c.kind !== "conflict").length;
    // The side panes are built first and read the result's state once it exists.
    let resultRef: EditorView | null = null;

    // ------------------------------------------------------------ result --

    const tracked = StateField.define<Tracked[]>({
      create: (state) =>
        chunks.map((chunk, index) => {
          const range = merged.ranges[index] ?? { from: 0, to: 0 };
          return {
            kind: chunk.kind,
            from: lineOffset(state, range.from),
            to: lineOffset(state, range.to),
            resolved: chunk.kind !== "conflict",
            applied: [],
          };
        }),
      update: (value, tr) => updateTracked(value, tr),
    });

    const resultDecorations = EditorView.decorations.compute([tracked], (state) => {
      const builder = new RangeSetBuilder<Decoration>();
      for (const chunk of state.field(tracked)) {
        if (chunk.kind === "same") continue;
        const style =
          chunk.kind !== "conflict" ? "change" : chunk.resolved ? "resolved" : "conflict";
        addLines(builder, state, chunk.from, chunk.to, style);
      }
      return builder.finish();
    });

    const resultGutter = gutter({
      class: "cm-merge-actions",
      markers: (view) => {
        const builder = new RangeSetBuilder<GutterMarker>();
        view.state.field(tracked).forEach((chunk, index) => {
          if (chunk.kind === "conflict" && !chunk.resolved) {
            const at = view.state.doc.lineAt(chunk.from).from;
            builder.add(
              at,
              at,
              new ActionMarker(index, "✕", "Keep the result as it is", () => ignore(index)),
            );
          }
        });
        return builder.finish();
      },
    });

    // ------------------------------------------------------------- sides --

    const sidePane = (side: Side): Extension => {
      const ranges = chunks.map((chunk) => chunk[side]);
      const decorations = StateField.define<DecorationSet>({
        create: (state) => sideDecorations(state, side, ranges),
        update: (value, tr) =>
          tr.effects.some((e) => e.is(refresh)) ? sideDecorations(tr.state, side, ranges) : value,
        provide: (field) => EditorView.decorations.from(field),
      });
      const markers = StateField.define({
        create: (state) => sideMarkers(state, side, ranges),
        update: (value, tr) =>
          tr.effects.some((e) => e.is(refresh)) ? sideMarkers(tr.state, side, ranges) : value,
      });
      return [
        decorations,
        markers,
        gutter({ class: "cm-merge-actions", markers: (view) => view.state.field(markers) }),
      ];
    };

    function sideDecorations(state: EditorState, side: Side, ranges: LineRange[]): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      const current = resultRef?.state.field(tracked);
      chunks.forEach((chunk, index) => {
        if (!changedOn(chunk, side)) return;
        const resolved = current?.[index]?.resolved ?? chunk.kind !== "conflict";
        const style = chunk.kind !== "conflict" ? "change" : resolved ? "resolved" : "conflict";
        const range = ranges[index] ?? { from: 0, to: 0 };
        addLines(builder, state, lineOffset(state, range.from), lineOffset(state, range.to), style);
      });
      return builder.finish();
    }

    function sideMarkers(state: EditorState, side: Side, ranges: LineRange[]) {
      const builder = new RangeSetBuilder<GutterMarker>();
      const current = resultRef?.state.field(tracked);
      chunks.forEach((chunk, index) => {
        const status = current?.[index];
        if (chunk.kind !== "conflict" || !status || status.applied.includes(side)) return;
        const range = ranges[index] ?? { from: 0, to: 0 };
        const at = lineOffset(state, range.from);
        const arrow = side === "local" ? "»" : "«";
        const verb = status.applied.length > 0 ? "Append" : "Accept";
        const label = `${verb} ${side === "local" ? "yours" : "theirs"}`;
        builder.add(at, at, new ActionMarker(index, arrow, label, () => apply(index, side)));
      });
      return builder.finish();
    }

    // ------------------------------------------------------------ layout --

    const status = element("span", "compare-status");
    const toolbar = element("div", "compare-toolbar");
    const title = element("span", "compare-title");
    title.textContent = request.title;
    const previous = iconButton(GLYPHS.up, "Previous conflict (⇧F7)", () => go(-1));
    const next = iconButton(GLYPHS.downward, "Next conflict (F7)", () => go(1));
    const acceptLocal = button(
      "Accept Yours",
      "Resolve every remaining conflict with your version",
      () => acceptAll("local"),
    );
    const acceptRemote = button(
      "Accept Theirs",
      "Resolve every remaining conflict with their version",
      () => acceptAll("remote"),
    );
    const cancel = button("Cancel", "Close without changing anything", () => finish(false));
    const applyButton = button("Apply", "Use the result", () => void confirmApply());
    applyButton.classList.add("compare-primary");
    toolbar.append(
      title,
      status,
      previous,
      next,
      acceptLocal,
      acceptRemote,
      spacer(),
      cancel,
      applyButton,
    );

    const panes = element("div", "merge-panes");
    const pane = (heading: string) => {
      const column = element("div", "merge-pane");
      const header = element("div", "compare-pane-title");
      header.textContent = heading;
      header.title = heading;
      const parent = element("div", "merge-editor");
      column.append(header, parent);
      panes.append(column);
      return parent;
    };
    const localParent = pane(`${request.local.title} (read-only)`);
    const resultParent = pane("Result");
    const remoteParent = pane(`${request.remote.title} (read-only)`);
    host.replaceChildren(toolbar, panes);

    const language = new Compartment();
    const localView = new EditorView({
      parent: localParent,
      doc: block(local.lines),
      extensions: [env.paneExtensions(false), language.of([]), sidePane("local")],
    });
    const remoteView = new EditorView({
      parent: remoteParent,
      doc: block(remote.lines),
      extensions: [env.paneExtensions(false), language.of([]), sidePane("remote")],
    });
    const resultView: EditorView = new EditorView({
      parent: resultParent,
      doc: block(merged.lines),
      extensions: [
        env.paneExtensions(true),
        language.of([]),
        tracked,
        resultDecorations,
        resultGutter,
        EditorView.updateListener.of((update) => {
          const changed =
            update.docChanged ||
            update.transactions.some((tr) => tr.effects.some((e) => e.is(resolve)));
          if (changed) {
            for (const view of [localView, remoteView])
              view.dispatch({ effects: refresh.of(null) });
            updateStatus();
          }
        }),
      ],
    });
    resultRef = resultView;
    for (const view of [localView, remoteView]) view.dispatch({ effects: refresh.of(null) });
    void env.languageFor(request.fileName).then((support) => {
      for (const view of [localView, resultView, remoteView]) {
        view.dispatch({ effects: language.reconfigure(support) });
      }
    });

    // ------------------------------------------------------------ actions --

    function updateTracked(value: Tracked[], tr: Transaction): Tracked[] {
      let next = value;
      if (tr.docChanged) {
        next = next.map((chunk) => ({
          ...chunk,
          from: tr.changes.mapPos(chunk.from, -1),
          to: tr.changes.mapPos(chunk.to, 1),
        }));
        // Editing a conflict by hand resolves it.
        if (!tr.annotation(fromAction)) {
          tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
            next = next.map((chunk) =>
              chunk.kind === "conflict" && !chunk.resolved && fromB <= chunk.to && toB >= chunk.from
                ? { ...chunk, resolved: true }
                : chunk,
            );
          });
        }
      }
      for (const effect of tr.effects) {
        if (!effect.is(resolve)) continue;
        const { index, applied } = effect.value;
        next = next.map((chunk, i) =>
          i === index
            ? {
                ...chunk,
                resolved: true,
                applied: applied ? [...chunk.applied, applied] : chunk.applied,
              }
            : chunk,
        );
      }
      return next;
    }

    /** Takes `side`'s version of chunk `index`; after the other side, appends it. */
    function apply(index: number, side: Side): void {
      const chunk = resultView.state.field(tracked)[index];
      const source = chunks[index];
      if (!chunk || !source) return;
      const text = block(slice(side === "local" ? local.lines : remote.lines, source[side]));
      const append = chunk.applied.length > 0;
      resultView.dispatch({
        changes: append
          ? { from: chunk.to, insert: text }
          : { from: chunk.from, to: chunk.to, insert: text },
        effects: resolve.of({ index, applied: side }),
        annotations: fromAction.of(true),
      });
    }

    function ignore(index: number): void {
      resultView.dispatch({ effects: resolve.of({ index }) });
    }

    function acceptAll(side: Side): void {
      resultView.state.field(tracked).forEach((chunk, index) => {
        if (chunk.kind === "conflict" && !chunk.resolved) apply(index, side);
      });
    }

    function unresolved(): number {
      return resultView.state.field(tracked).filter((c) => c.kind === "conflict" && !c.resolved)
        .length;
    }

    function updateStatus(): void {
      const left = unresolved();
      const parts = [
        totalConflicts === 0
          ? "No conflicts"
          : left === 0
            ? "All conflicts resolved"
            : `${left} of ${totalConflicts} conflict${totalConflicts === 1 ? "" : "s"} left`,
      ];
      if (autoApplied > 0) {
        parts.push(`${autoApplied} change${autoApplied === 1 ? "" : "s"} applied automatically`);
      }
      status.textContent = parts.join(" · ");
      previous.disabled = next.disabled = acceptLocal.disabled = acceptRemote.disabled = left === 0;
    }
    updateStatus();

    /** Moves to the next (or previous) unresolved conflict, wrapping. */
    function go(direction: 1 | -1): void {
      const starts = resultView.state
        .field(tracked)
        .filter((c) => c.kind === "conflict" && !c.resolved)
        .map((c) => c.from);
      if (starts.length === 0) return;
      const cursor = resultView.state.selection.main.head;
      const target =
        direction === 1
          ? (starts.find((start) => start > cursor) ?? starts[0])
          : ([...starts].reverse().find((start) => start < cursor) ?? starts.at(-1));
      if (target === undefined) return;
      resultView.dispatch({
        selection: EditorSelection.cursor(target),
        effects: EditorView.scrollIntoView(target, { y: "center" }),
      });
      resultView.focus();
    }

    // ----------------------------------------------------- scroll syncing --

    /** Line ranges of every chunk in each pane, the result's as edited so far. */
    function alignment(view: EditorView): LineRange[] {
      if (view === localView) return chunks.map((c) => c.local);
      if (view === remoteView) return chunks.map((c) => c.remote);
      const state = resultView.state;
      return state.field(tracked).map((c) => ({
        from: state.doc.lineAt(c.from).number - 1,
        to:
          c.to === c.from ? state.doc.lineAt(c.from).number - 1 : state.doc.lineAt(c.to).number - 1,
      }));
    }

    let syncing = false;
    function syncFrom(source: EditorView): void {
      if (syncing) return;
      syncing = true;
      const scroller = source.scrollDOM;
      const top = Math.max(0, scroller.scrollTop - source.documentPadding.top);
      const lineBlock = source.lineBlockAtHeight(top);
      const fraction = lineBlock.height > 0 ? (top - lineBlock.top) / lineBlock.height : 0;
      const line = source.state.doc.lineAt(lineBlock.from).number - 1;
      const sourceRanges = alignment(source);
      const index = Math.max(
        0,
        sourceRanges.findIndex((range) => line < range.to),
      );
      for (const target of [localView, resultView, remoteView]) {
        if (target === source) continue;
        const from = sourceRanges[index];
        const to = alignment(target)[index];
        if (!from || !to) continue;
        const offset = Math.min(line - from.from, Math.max(0, to.to - to.from - 1));
        const targetLine = to.from + Math.max(0, offset);
        const targetBlock = target.lineBlockAt(lineOffset(target.state, targetLine));
        target.scrollDOM.scrollTop =
          targetBlock.top + target.documentPadding.top + fraction * targetBlock.height;
      }
      requestAnimationFrame(() => (syncing = false));
    }
    for (const view of [localView, resultView, remoteView]) {
      view.scrollDOM.addEventListener("scroll", () => syncFrom(view), { passive: true });
    }

    // ------------------------------------------------------------ finish --

    function onKey(event: KeyboardEvent): void {
      if (event.key === "F7") {
        event.preventDefault();
        go(event.shiftKey ? -1 : 1);
      }
    }
    host.addEventListener("keydown", onKey);

    async function confirmApply(): Promise<void> {
      const left = unresolved();
      if (
        left > 0 &&
        !(await env.confirm(
          `${left} conflict${left === 1 ? " is" : "s are"} unresolved; the result keeps the text shown for ${left === 1 ? "it" : "them"}. Apply anyway?`,
          "Apply",
        ))
      ) {
        return;
      }
      finish(true);
    }

    function finish(applied: boolean): void {
      host.removeEventListener("keydown", onKey);
      let text = resultView.state.doc.toString();
      if (!finalNewline && text.endsWith("\n")) text = text.slice(0, -1);
      for (const view of [localView, resultView, remoteView]) view.destroy();
      host.replaceChildren();
      done({ applied, text: applied ? text : "" });
    }

    resultView.focus();
    if (totalConflicts > 0) go(1);
  });
}

/** Whether `chunk` differs from the base on `side` (what that pane highlights). */
function changedOn(chunk: MergeChunk, side: Side): boolean {
  if (chunk.kind === "same") return false;
  if (chunk.kind === "conflict" || chunk.kind === "both") return true;
  return chunk.kind === side;
}

/** Highlights the lines from `from` to `to`; an empty range marks a gap. */
function addLines(
  builder: RangeSetBuilder<Decoration>,
  state: EditorState,
  from: number,
  to: number,
  style: "change" | "conflict" | "resolved",
): void {
  if (from >= to) {
    const line = state.doc.lineAt(Math.min(from, state.doc.length));
    builder.add(
      line.from,
      line.from,
      Decoration.line({ class: `cm-merge-gap cm-merge-${style}-gap` }),
    );
    return;
  }
  for (let pos = from; pos < to;) {
    const line = state.doc.lineAt(pos);
    builder.add(line.from, line.from, Decoration.line({ class: `cm-merge-${style}` }));
    pos = line.to + 1;
  }
}

class ActionMarker extends GutterMarker {
  constructor(
    /** The chunk it acts on: equal-looking buttons for other chunks must not be reused. */
    private readonly chunk: number,
    private readonly label: string,
    private readonly title: string,
    private readonly action: () => void,
  ) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof ActionMarker &&
      other.chunk === this.chunk &&
      other.label === this.label &&
      other.title === this.title
    );
  }

  override toDOM(): Node {
    const created = document.createElement("button");
    created.className = "cm-merge-action";
    created.textContent = this.label;
    created.title = this.title;
    created.setAttribute("aria-label", this.title);
    created.addEventListener("mousedown", (event) => {
      event.preventDefault();
      this.action();
    });
    return created;
  }
}
