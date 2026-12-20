// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { shortDate } from "../core/githistory";
import type { Blame } from "../core/types";
import { blameLine, blameMarkers } from "./blamegutter";

const NOW = Date.UTC(2026, 5, 1);
const DAY = 86_400;
const OLD = NOW / 1000 - 1000 * DAY;
const RECENT = NOW / 1000 - 2 * DAY;

/** Lines 1–2 by Ann long ago, line 3 by Bob lately, line 4 not committed. */
const BLAME: Blame = {
  commits: [
    { hash: "a".repeat(40), author: "Ann", date: OLD, summary: "Start", uncommitted: false },
    { hash: "b".repeat(40), author: "Bob", date: RECENT, summary: "Tweak", uncommitted: false },
    { hash: "0".repeat(40), author: "Not Committed Yet", date: 0, summary: "", uncommitted: true },
  ],
  lines: [0, 0, 1, 2],
};

describe("the blame gutter", () => {
  let view: EditorView;
  let load: ReturnType<typeof vi.fn<(text: string) => Promise<Blame | null>>>;
  let show: ReturnType<typeof vi.fn<(hash: string) => void>>;

  function mount(text = "one\ntwo\nthree\nfour"): void {
    view = new EditorView({
      state: EditorState.create({ doc: text, extensions: blameMarkers({ load, show }) }),
      parent: document.body,
    });
  }
  const line = (n: number) => blameLine(view.state, n, NOW);
  const type = (text: string) =>
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } });

  beforeEach(() => {
    vi.useFakeTimers();
    load = vi.fn(() => Promise.resolve(BLAME));
    show = vi.fn();
  });

  afterEach(() => {
    view.destroy();
    vi.useRealTimers();
  });

  it("reads the blame of the text at once and labels the first line of each block", async () => {
    mount();
    expect(line(1)).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledWith("one\ntwo\nthree\nfour");

    expect(line(1)).toMatchObject({ text: `Ann  ${shortDate(OLD)}`, hash: "a".repeat(40) });
    expect(line(1)?.title).toBe(`Start\nAnn, ${shortDate(OLD)}\naaaaaaa`);
    // Same commit as the line above: no label, same shading.
    expect(line(2)).toMatchObject({ text: "", hash: "a".repeat(40) });
    expect(line(3)?.text).toBe(`Bob  ${shortDate(RECENT)}`);
    expect(line(4)).toMatchObject({ text: "Not Committed Yet", title: "Not committed yet" });
  });

  it("shades older lines more", async () => {
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(line(1)?.bucket).toBe(4);
    expect(line(3)?.bucket).toBe(0);
  });

  it("reads again once typing pauses, not on every key", async () => {
    mount();
    await vi.advanceTimersByTimeAsync(0);
    type("a");
    await vi.advanceTimersByTimeAsync(300);
    type("b");
    await vi.advanceTimersByTimeAsync(300);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith("one\ntwo\nthree\nfourab");
  });

  it("drops an answer for text that has changed since", async () => {
    let answer: (blame: Blame) => void = () => {};
    load.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    mount();
    await vi.advanceTimersByTimeAsync(0);
    type("!");
    answer(BLAME);
    await vi.advanceTimersByTimeAsync(0);
    expect(line(1)).toBeNull();
    // The newer read fills it in.
    await vi.advanceTimersByTimeAsync(600);
    expect(line(1)?.text).toContain("Ann");
  });

  it("shows nothing for a file Git cannot blame", async () => {
    load.mockRejectedValue(new Error("no such path in HEAD"));
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(line(1)).toBeNull();
  });

  it("does not touch a closed editor", async () => {
    let answer: (blame: Blame) => void = () => {};
    load.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    mount();
    await vi.advanceTimersByTimeAsync(0);
    const dispatch = vi.spyOn(view, "dispatch");
    view.destroy();
    answer(BLAME);
    await vi.advanceTimersByTimeAsync(1000);
    expect(dispatch).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
