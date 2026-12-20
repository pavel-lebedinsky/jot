// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { history, undo } from "@codemirror/commands";

import {
  changeAt,
  changeBase,
  changeMarkerLines,
  changeMarkers,
  goToChange,
  rollbackChange,
} from "./changegutter";

const BASE = "a\nb\nc\nd\ne\n";

describe("the change gutter", () => {
  let view: EditorView;

  function mount(text: string, base: string | null = BASE): void {
    view = new EditorView({
      state: EditorState.create({
        doc: text,
        extensions: [history(), changeMarkers({ showDiff: vi.fn() })],
      }),
      parent: document.body,
    });
    view.dispatch({ effects: changeBase(base) });
  }
  const markers = () => changeMarkerLines(view.state);
  const cursorLine = () => view.state.doc.lineAt(view.state.selection.main.head).number;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    view.destroy();
    vi.useRealTimers();
  });

  it("marks added, changed and deleted lines against the base", async () => {
    // b changed, d deleted, x added after e.
    mount("a\nB\nc\ne\nx\n");
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([
      [2, "modified"],
      [4, "deleted"],
      [5, "added"],
    ]);
  });

  it("marks deleted lines on the line that follows them", async () => {
    mount("a\nb\nc\n");
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([[4, "deleted"]]);
  });

  it("marks lines deleted at the very end of the file on its last line", async () => {
    mount("a\nb\nc", "a\nb\nc\nd\ne");
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([[3, "deleted-end"]]);
  });

  it("shows nothing for an unchanged file or without a base", async () => {
    mount(BASE);
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([]);

    view.destroy();
    mount("all\nnew\n", null);
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([]);
  });

  it("recomputes shortly after typing stops, keeping markers on their lines meanwhile", async () => {
    mount("a\nB\nc\nd\ne\n");
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([[2, "modified"]]);

    // A new first line: the old marker moves down with its text at once…
    view.dispatch({ changes: { from: 0, insert: "new\n" } });
    expect(markers()).toEqual([[3, "modified"]]);
    // …and the new line is marked after the pause.
    await vi.advanceTimersByTimeAsync(100);
    expect(markers()).toEqual([[3, "modified"]]);
    await vi.advanceTimersByTimeAsync(100);
    expect(markers()).toEqual([
      [1, "added"],
      [3, "modified"],
    ]);
  });

  it("clears the markers when the base goes away (the file became untracked)", async () => {
    mount("a\nB\nc\nd\ne\n");
    await vi.advanceTimersByTimeAsync(0);
    view.dispatch({ effects: changeBase(null) });
    await vi.advanceTimersByTimeAsync(0);
    expect(markers()).toEqual([]);
  });

  describe("rolling back from the popup", () => {
    async function rollBackLine(line: number): Promise<void> {
      await vi.advanceTimersByTimeAsync(0);
      const region = changeAt(view, line);
      if (!region) throw new Error(`no change on line ${line}`);
      rollbackChange(view, region);
      await vi.advanceTimersByTimeAsync(200);
    }
    const text = () => view.state.doc.toString();

    it("puts back changed lines, leaving the other changes alone", async () => {
      mount("a\nB\nc\nD\ne\n");
      await rollBackLine(2);
      expect(text()).toBe("a\nb\nc\nD\ne\n");
      expect(markers()).toEqual([[4, "modified"]]);
    });

    it("removes added lines", async () => {
      mount("a\nnew\nmore\nb\nc\nd\ne\n");
      await rollBackLine(3);
      expect(text()).toBe(BASE);
      expect(markers()).toEqual([]);
    });

    it("restores deleted lines, also at the end of the file", async () => {
      mount("a\nd\ne\n");
      await rollBackLine(2);
      expect(text()).toBe(BASE);

      view.destroy();
      mount("a\nb\nc", "a\nb\nc\nd\ne");
      await rollBackLine(3);
      expect(text()).toBe("a\nb\nc\nd\ne");
    });

    it("can be undone", async () => {
      mount("a\nB\nc\nd\ne\n");
      await rollBackLine(2);
      undo(view);
      expect(text()).toBe("a\nB\nc\nd\ne\n");
    });

    it("finds no change on an unchanged line, or without a base", async () => {
      mount("a\nB\nc\nd\ne\n");
      await vi.advanceTimersByTimeAsync(0);
      expect(changeAt(view, 1)).toBeNull();
      view.dispatch({ effects: changeBase(null) });
      expect(changeAt(view, 2)).toBeNull();
    });
  });

  it("goes to the next and previous change, wrapping around", async () => {
    mount("a\nB\nc\nd\nE\n");
    // happy-dom reports selection changes synchronously, unlike browsers, which
    // CodeMirror cannot take inside an update; keep the editor unfocused.
    vi.spyOn(view, "focus").mockImplementation(() => {});
    await vi.advanceTimersByTimeAsync(0);
    goToChange(view, 1);
    expect(cursorLine()).toBe(2);
    goToChange(view, 1);
    expect(cursorLine()).toBe(5);
    goToChange(view, 1);
    expect(cursorLine()).toBe(2);
    goToChange(view, -1);
    expect(cursorLine()).toBe(5);
  });

  it("does not move without changes", async () => {
    mount(BASE);
    await vi.advanceTimersByTimeAsync(0);
    goToChange(view, 1);
    expect(cursorLine()).toBe(1);
  });
});
