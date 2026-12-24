// @vitest-environment happy-dom
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { minimap } from "./minimap";

describe("the minimap beside the editor", () => {
  it("is there while switched on", () => {
    const shown = new Compartment();
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "a\nb", extensions: shown.of(minimap()) }),
    });
    expect(view.dom.querySelector(".cm-minimap-slider")).not.toBeNull();
    expect(view.dom.classList.contains("cm-has-minimap")).toBe(true);

    view.dispatch({ effects: shown.reconfigure([]) });
    expect(view.dom.querySelector(".cm-minimap")).toBeNull();
    expect(view.dom.classList.contains("cm-has-minimap")).toBe(false);
    view.destroy();
  });
});
