// @vitest-environment happy-dom
import { openSearchPanel, searchPanelOpen } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { findAndReplace } from "./searchpanel";

describe("find and replace", () => {
  let view: EditorView;

  const open = (doc: string, readOnly = false) => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        extensions: [findAndReplace(), EditorState.readOnly.of(readOnly)],
      }),
    });
    openSearchPanel(view);
  };
  afterEach(() => {
    view.destroy();
    document.body.replaceChildren();
  });

  const $ = (name: string) => view.dom.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const count = () => view.dom.querySelector(".find-count")?.textContent;
  const type = (name: string, value: string) => {
    $(name).value = value;
    $(name).dispatchEvent(new Event("input"));
  };
  const press = (name: string, key: string, shiftKey = false) =>
    $(name).dispatchEvent(
      new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
    );

  it("counts the matches and steps through them", () => {
    open("one One one");
    type("search", "one");
    expect(count()).toBe("3 found");
    press("search", "Enter");
    expect(count()).toBe("1 of 3");
    press("search", "Enter", true);
    expect(count()).toBe("3 of 3");
  });

  it("narrows by the options in the box", () => {
    open("one One onesie");
    type("search", "one");
    $("caseSensitive").click();
    expect($("caseSensitive").getAttribute("aria-pressed")).toBe("true");
    expect(count()).toBe("2 found");
    $("wholeWord").click();
    expect(count()).toBe("1 found");
    type("search", "(");
    $("wholeWord").click();
    $("regexp").click();
    expect(count()).toBe("Invalid pattern");
  });

  it("replaces one or all, and closes", () => {
    open("a a a");
    type("search", "a");
    type("replace", "b");
    press("search", "Enter");
    $("replace-one").click();
    expect(view.state.doc.toString()).toBe("b a a");
    $("replace-all").click();
    expect(view.state.doc.toString()).toBe("b b b");
    expect(count()).toBe("No results");
    $("close").click();
    expect(searchPanelOpen(view.state)).toBe(false);
  });

  it("offers no replacing in a read-only tab", () => {
    open("a", true);
    expect(view.dom.querySelector('[name="replace"]')).toBeNull();
  });
});
