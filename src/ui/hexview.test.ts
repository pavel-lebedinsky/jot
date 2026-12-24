// @vitest-environment happy-dom
import { history, undo } from "@codemirror/commands";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { beforeEach, describe, expect, it } from "vitest";

import { HexView, type HexTarget } from "./hexview";

describe("the hex editor", () => {
  let view: HexView;
  let state: EditorState;
  let target: HexTarget;

  beforeEach(() => {
    document.body.replaceChildren();
    state = EditorState.create({
      doc: "ABC\r\n\0z",
      extensions: [history(), EditorState.lineSeparator.of("\n")],
    });
    target = {
      get state() {
        return state;
      },
      dispatch(spec: TransactionSpec) {
        state = state.update(spec).state;
      },
    };
    view = new HexView(document.body, () => {});
    view.show(target, 0);
  });

  const bytes = () => state.doc.sliceString(0, state.doc.length, "\n");
  const press = (...keys: string[]) => {
    for (const key of keys) {
      view.dom
        .querySelector(".hex-scroll")
        ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  };
  const row = () => view.dom.querySelector(".hex-row")?.textContent;

  it("shows offsets, bytes and characters", () => {
    expect(row()).toContain("00000000");
    expect(row()).toContain("4142430D0A007A");
    expect(row()).toContain("ABC...z");
  });

  it("types over bytes in hex, keeping the rest", () => {
    press("f", "f");
    expect(bytes()).toBe("\xffBC\r\n\0z");
    expect(state.selection.main.head).toBe(1);
    press("Tab", "x");
    expect(bytes()).toBe("\xffxC\r\n\0z");
  });

  it("inserts, deletes and appends", () => {
    press("Insert", "3", "1");
    expect(bytes()).toBe("1ABC\r\n\0z");
    press("Backspace");
    expect(bytes()).toBe("ABC\r\n\0z");
    press("Delete");
    expect(bytes()).toBe("BC\r\n\0z");
    press("Insert", "End");
    press("ArrowRight", "2", "1");
    expect(bytes().endsWith("z!")).toBe(true);
  });

  it("undoes", () => {
    press("0", "0");
    const apply = () => undo({ state, dispatch: (transaction) => (state = transaction.state) });
    apply();
    apply();
    expect(bytes()).toBe("ABC\r\n\0z");
  });

  it("finds bytes and goes to an offset", () => {
    const [find, goto] = view.dom.querySelectorAll("input");
    const enter = (input: HTMLInputElement | undefined, value: string) => {
      if (!input) return;
      input.value = value;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    };
    enter(find, "0d 0a");
    expect([state.selection.main.anchor, state.selection.main.head]).toEqual([3, 4]);
    enter(goto, "0x6");
    expect(state.selection.main.head).toBe(6);
    enter(goto, "99");
    expect(view.dom.textContent).toContain("No such offset");
  });
});
