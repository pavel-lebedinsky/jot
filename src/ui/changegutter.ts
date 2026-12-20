// Change markers: a narrow gutter beside the line numbers showing how the
// file differs from its last commit. Green bars are added lines, blue bars
// changed lines, a small red triangle marks deleted lines. Clicking a bar
// shows the old text with Rollback and Show Diff.

import {
  EditorSelection,
  type EditorState,
  type Extension,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  GutterMarker,
  gutter,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

import {
  type ChangeKind,
  changeRegions,
  MAX_REGIONS,
  nextLine,
  type Region,
  regionLines,
  rollbackEdit,
} from "../core/changes";

export interface ChangeCallbacks {
  /** The popup's Show Diff was clicked. */
  showDiff(): void;
}

/** How long typing must pause before the markers are recomputed. */
const RECOMPUTE_DELAY_MS = 150;

interface Base {
  text: string;
  lines: string[];
}

interface Popup {
  pos: number;
  region: Region;
}

/** The text to compare with, or `null` for no markers (untracked, not in a repository). */
const setBase = StateEffect.define<string | null>();
const setMarkers = StateEffect.define<RangeSet<GutterMarker>>();
const openPopup = StateEffect.define<Popup>();
const closePopup = StateEffect.define();

export function changeBase(base: string | null): StateEffect<string | null> {
  return setBase.of(base);
}

const baseField = StateField.define<Base | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setBase)) {
        return effect.value === null
          ? null
          : { text: effect.value, lines: effect.value.split("\n") };
      }
    }
    return value;
  },
});

const markersField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let next = tr.docChanged ? value.map(tr.changes) : value;
    for (const effect of tr.effects) if (effect.is(setMarkers)) next = effect.value;
    return next;
  },
});

const popupField = StateField.define<Popup | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(openPopup)) return effect.value;
      if (effect.is(closePopup)) return null;
    }
    return tr.docChanged || tr.selection ? null : value;
  },
});

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: ChangeKind | "deleted-end") {
    super();
    this.elementClass = `cm-change cm-change-${kind}`;
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof ChangeMarker && other.kind === this.kind;
  }
}

const MARKERS = {
  added: new ChangeMarker("added"),
  modified: new ChangeMarker("modified"),
  deleted: new ChangeMarker("deleted"),
  "deleted-end": new ChangeMarker("deleted-end"),
};

function markersFor(doc: Text, regions: readonly Region[]): RangeSet<GutterMarker> {
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const region of regions) {
    if (region.kind === "deleted") {
      const atEnd = region.fromB >= doc.lines;
      const line = doc.line(Math.min(region.fromB, doc.lines - 1) + 1);
      builder.add(line.from, line.from, MARKERS[atEnd ? "deleted-end" : "deleted"]);
      continue;
    }
    for (let index = region.fromB; index < region.toB; index++) {
      const line = doc.line(index + 1);
      builder.add(line.from, line.from, MARKERS[region.kind]);
    }
  }
  return builder.finish();
}

/** Recomputes the markers shortly after the text or the base changes. */
const recompute = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(view: EditorView) {
      this.schedule(view, 0);
    }

    update(update: ViewUpdate): void {
      if (update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setBase)))) {
        this.schedule(update.view, 0);
      } else if (update.docChanged) {
        this.schedule(update.view, RECOMPUTE_DELAY_MS);
      }
    }

    destroy(): void {
      if (this.timer !== null) clearTimeout(this.timer);
    }

    private schedule(view: EditorView, delay: number): void {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        const base = view.state.field(baseField);
        if (base === null && view.state.field(markersField).size === 0) return;
        const regions = base === null ? [] : changeRegions(base.text, view.state.doc.toString());
        const shown = regions.length > MAX_REGIONS ? [] : regions;
        view.dispatch({ effects: setMarkers.of(markersFor(view.state.doc, shown)) });
      }, delay);
    }
  },
);

/**
 * The change whose marker is on line `lineNumber` (1-based), or `null`: what a
 * click on the gutter there opens.
 */
export function changeAt(view: EditorView, lineNumber: number): Region | null {
  const base = view.state.field(baseField, false);
  return base ? regionAt(view, base, lineNumber - 1) : null;
}

/** Puts back the committed lines of `region`, as the popup's Rollback does; undoable. */
export function rollbackChange(view: EditorView, region: Region): void {
  const base = view.state.field(baseField, false);
  if (!base) return;
  const edit = rollbackEdit(base.lines, region, view.state.doc.toString());
  view.dispatch({
    changes: edit,
    selection: EditorSelection.cursor(edit.from),
    effects: closePopup.of(null),
    userEvent: "input.revert",
  });
}

/** The region whose marker is on `lineIndex` (0-based) of the current text. */
function regionAt(view: EditorView, base: Base, lineIndex: number): Region | null {
  const lineCount = view.state.doc.lines;
  const regions = changeRegions(base.text, view.state.doc.toString());
  return (
    regions.find((region) =>
      region.kind === "deleted"
        ? Math.min(region.fromB, lineCount - 1) === lineIndex
        : lineIndex >= region.fromB && lineIndex < region.toB,
    ) ?? null
  );
}

const TITLES: Record<ChangeKind, string> = {
  added: "Added lines",
  modified: "Changed lines",
  deleted: "Deleted lines",
};

function popupDom(
  view: EditorView,
  popup: Popup,
  base: Base,
  callbacks: ChangeCallbacks,
): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-change-popup";

  const header = document.createElement("div");
  header.className = "cm-change-popup-header";
  const title = document.createElement("span");
  title.textContent = TITLES[popup.region.kind];
  header.append(
    title,
    popupButton("Rollback", "Put the old lines back", () => {
      rollbackChange(view, popup.region);
      view.focus();
    }),
    popupButton("Show Diff", "Compare with the last commit", () => {
      view.dispatch({ effects: closePopup.of(null) });
      callbacks.showDiff();
    }),
    popupButton("×", "Close (Esc)", () => {
      view.dispatch({ effects: closePopup.of(null) });
      view.focus();
    }),
  );

  const body = document.createElement("pre");
  body.className = "cm-change-popup-body";
  const old = base.lines.slice(popup.region.fromA, popup.region.toA);
  body.textContent = old.length === 0 ? "These lines are new." : old.join("\n");
  dom.append(header, body);
  return dom;
}

function popupButton(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.title = title;
  // Keep the editor's focus and selection.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", onClick);
  return button;
}

/** The markers shown, as `[line, kind]` (1-based lines), for tests. */
export function changeMarkerLines(state: EditorState): [number, string][] {
  const lines: [number, string][] = [];
  const cursor = (state.field(markersField, false) ?? RangeSet.empty).iter();
  while (cursor.value !== null) {
    if (cursor.value instanceof ChangeMarker) {
      lines.push([state.doc.lineAt(cursor.from).number, cursor.value.kind]);
    }
    cursor.next();
  }
  return lines;
}

/** Moves the cursor to the next (or previous) change, wrapping around. */
export function goToChange(view: EditorView, direction: 1 | -1): void {
  const base = view.state.field(baseField, false);
  if (!base) return;
  const doc = view.state.doc;
  const regions = changeRegions(base.text, doc.toString());
  const target = nextLine(
    regionLines(regions, doc.lines),
    doc.lineAt(view.state.selection.main.head).number - 1,
    direction,
  );
  if (target === null) return;
  const pos = doc.line(target + 1).from;
  view.dispatch({
    selection: EditorSelection.cursor(pos),
    effects: EditorView.scrollIntoView(pos, { y: "center" }),
  });
  view.focus();
}

export function changeMarkers(callbacks: ChangeCallbacks): Extension {
  return [
    baseField,
    markersField,
    popupField,
    recompute,
    gutter({
      class: "cm-change-gutter",
      markers: (view) => view.state.field(markersField),
      domEventHandlers: {
        mousedown(view, block, event) {
          const base = view.state.field(baseField);
          if (!base || !(event instanceof MouseEvent) || event.button !== 0) return false;
          const lineIndex = view.state.doc.lineAt(block.from).number - 1;
          const region = regionAt(view, base, lineIndex);
          if (!region) return false;
          const open = view.state.field(popupField);
          view.dispatch({
            effects:
              open?.pos === block.from
                ? closePopup.of(null)
                : openPopup.of({ pos: block.from, region }),
          });
          return true;
        },
      },
    }),
    showTooltip.compute([popupField, baseField], (state): Tooltip | null => {
      const popup = state.field(popupField);
      const base = state.field(baseField);
      if (!popup || !base) return null;
      return {
        pos: popup.pos,
        above: false,
        create: (view) => ({ dom: popupDom(view, popup, base, callbacks) }),
      };
    }),
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.key !== "Escape" || view.state.field(popupField) === null) return false;
        view.dispatch({ effects: closePopup.of(null) });
        return true;
      },
    }),
  ];
}
