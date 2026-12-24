// Blame: a gutter left of the line numbers saying who last changed each
// line and when, shaded by age. The text of the editor is blamed, so lines
// typed since the last save show as "Not Committed Yet". Hover shows the
// commit message; click asks for that commit to be shown.

import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from "@codemirror/view";

import { ageBucket, shortDate, shortHash } from "../core/githistory";
import type { Blame } from "../core/types";

export interface BlameCallbacks {
  /** Blames `text`; `null` if there is nothing to show (not in a repository). */
  load(text: string): Promise<Blame | null>;
  /** A line's commit was clicked. */
  show(hash: string): void;
}

/** How long typing must pause before the blame is read again. */
const RELOAD_DELAY_MS = 600;

const setBlame = StateEffect.define<Blame | null>();

const blameField = StateField.define<Blame | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setBlame)) return effect.value;
    return value;
  },
});

class BlameMarker extends GutterMarker {
  constructor(
    readonly text: string,
    readonly bucket: number,
    readonly hash: string,
    readonly title: string,
  ) {
    super();
    this.elementClass = `cm-blame-line cm-blame-age-${bucket}`;
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof BlameMarker &&
      other.text === this.text &&
      other.bucket === this.bucket &&
      other.hash === this.hash
    );
  }

  override toDOM(): Node {
    const element = document.createElement("span");
    element.className = "cm-blame-text";
    element.textContent = this.text;
    element.title = this.title;
    return element;
  }
}

/** Fixed width for the gutter, so it does not jump as blame loads. */
class Spacer extends GutterMarker {
  override toDOM(): Node {
    const element = document.createElement("span");
    element.className = "cm-blame-text";
    element.textContent = "A long author name  2025-01-01";
    return element;
  }
}

function markerFor(blame: Blame | null, lineNumber: number, now: number): BlameMarker | null {
  const commit = blame?.commits[blame.lines[lineNumber - 1] ?? -1];
  if (!blame || !commit) return null;
  const previous = blame.lines[lineNumber - 2];
  const first = previous !== blame.lines[lineNumber - 1];
  const text = !first
    ? ""
    : `${commit.author}  ${commit.uncommitted ? "" : shortDate(commit.date)}`;
  const title = commit.uncommitted
    ? "Not committed yet"
    : `${commit.summary}\n${commit.author}, ${shortDate(commit.date)}\n${shortHash(commit.hash)}`;
  return new BlameMarker(text.trim(), ageBucket(commit.date, now), commit.hash, title);
}

/** What the gutter shows on line `lineNumber` (1-based), for tests; `null` before blame loads. */
export function blameLine(
  state: EditorState,
  lineNumber: number,
  now: number,
): { text: string; title: string; hash: string; bucket: number } | null {
  const marker = markerFor(state.field(blameField, false) ?? null, lineNumber, now);
  return (
    marker && { text: marker.text, title: marker.title, hash: marker.hash, bucket: marker.bucket }
  );
}

function blameGutter(callbacks: BlameCallbacks): Extension {
  return gutter({
    class: "cm-blame-gutter",
    lineMarker(view, line) {
      const number = view.state.doc.lineAt(line.from).number;
      return markerFor(view.state.field(blameField), number, Date.now());
    },
    lineMarkerChange: (update) =>
      update.state.field(blameField) !== update.startState.field(blameField),
    initialSpacer: () => new Spacer(),
    domEventHandlers: {
      click(view, line) {
        const number = view.state.doc.lineAt(line.from).number;
        const blame = view.state.field(blameField);
        const commit = blame?.commits[blame.lines[number - 1] ?? -1];
        if (commit && !commit.uncommitted) callbacks.show(commit.hash);
        return true;
      },
    },
  });
}

/** Reads the blame again a moment after the text stops changing. */
function reloader(callbacks: BlameCallbacks): Extension {
  return ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | null = null;
      private destroyed = false;

      constructor(private readonly view: EditorView) {
        this.schedule(0);
      }

      update(update: ViewUpdate): void {
        if (update.docChanged) this.schedule(RELOAD_DELAY_MS);
      }

      destroy(): void {
        this.destroyed = true;
        if (this.timer !== null) clearTimeout(this.timer);
      }

      private schedule(delay: number): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.reload(), delay);
      }

      private async reload(): Promise<void> {
        const text = this.view.state.doc.toString();
        let blame: Blame | null = null;
        try {
          blame = await callbacks.load(text);
        } catch {
          // Untracked or unreadable: no blame.
        }
        // The text moved on while Git was working; a newer reload is coming.
        if (this.destroyed || this.view.state.doc.toString() !== text) return;
        this.view.dispatch({ effects: setBlame.of(blame) });
      }
    },
  );
}

/** The blame gutter, ready to put in a compartment. */
export function blameMarkers(callbacks: BlameCallbacks): Extension {
  return [blameField, blameGutter(callbacks), reloader(callbacks)];
}
