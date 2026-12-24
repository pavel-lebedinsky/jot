// A second view of a document keeps no undo history of its own: it asks for
// the history of the first, so that both undo the same edits in one order.

import { redo, undo } from "@codemirror/commands";
import { type Extension, Facet, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

type Elsewhere = (redo: boolean) => void;

const elsewhere = Facet.define<Elsewhere, Elsewhere | null>({
  combine: (values) => values[0] ?? null,
});

/** Undoes (or redoes) the document of `view`, wherever its history is kept. */
export function undoShared(view: EditorView, again = false): boolean {
  const other = view.state.facet(elsewhere);
  if (!other) return (again ? redo : undo)(view);
  other(again);
  return true;
}

/** In place of `history()` in a view that follows another's. */
export function followHistory(run: Elsewhere): Extension {
  const back = (view: EditorView) => undoShared(view);
  const forward = (view: EditorView) => undoShared(view, true);
  return [
    elsewhere.of(run),
    Prec.highest(
      keymap.of([
        { key: "Mod-z", run: back, shift: forward, preventDefault: true },
        { key: "Mod-y", run: forward, preventDefault: true },
      ]),
    ),
    // The webview's own Undo must not rewrite the text behind our back.
    EditorView.domEventHandlers({
      beforeinput(event, view) {
        if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
        event.preventDefault();
        return undoShared(view, event.inputType === "historyRedo");
      },
    }),
  ];
}
