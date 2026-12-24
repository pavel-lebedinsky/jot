// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../core/settings";

import { EditorHost } from "./editor";

const callbacks = {
  onTextChanged: () => {},
  onViewChanged: () => {},
  onZoom: () => {},
  onShowChanges: () => {},
  onShowCommit: () => {},
  onBlameRequest: () => Promise.resolve(null),
  markdown: {
    openLink: () => {},
    loadImage: () => Promise.resolve(null),
    ask: () => Promise.resolve(null),
    onSelection: () => {},
  },
};

describe("the editor's two views", () => {
  it("shows one at a time: the hidden one must take no room", () => {
    const root = document.createElement("main");
    document.body.append(root);
    const editor = new EditorHost(root, callbacks);
    editor.open("text", "hello", "a.txt", null);
    editor.open("bytes", "\0\x01", "a.bin", null, false, true);
    const hex = () => root.querySelector<HTMLElement>(".hex-view")?.hidden;

    editor.show("bytes");
    expect(root.classList.contains("hex-shown")).toBe(true);
    expect(hex()).toBe(false);
    editor.show("text");
    expect(root.classList.contains("hex-shown")).toBe(false);
    expect(hex()).toBe(true);
    editor.show("bytes");
    editor.close("bytes");
    expect(root.classList.contains("hex-shown")).toBe(false);
  });

  // happy-dom does not rank one !important above another, so the rule is read.
  it("hides CodeMirror although it is styled display: flex !important", () => {
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).toMatch(/#panes \.editor\.hex-shown > \.cm-editor \{\s*display: none !important;/);
  });
});

describe("moving a tab between editors", () => {
  const editorIn = (changed: string[] = []) => {
    const root = document.createElement("main");
    document.body.append(root);
    const editor = new EditorHost(root, {
      ...callbacks,
      onTextChanged: (id) => changed.push(id),
    });
    return { root, editor };
  };

  it("keeps the unsaved text, its history, line endings and cursor", () => {
    const changed: string[] = [];
    const left = editorIn(changed);
    const right = editorIn(changed);
    const cursor = { selection: { anchor: 5, head: 6 }, scrollAnchor: null };
    left.editor.open("t", "one\r\ntwo\r\n", "a.txt", cursor);
    left.editor.show("t");
    left.editor.replaceRange("t", 0, 3, "ONE");

    right.editor.attach("t", left.editor.detach("t"));
    right.editor.show("t");

    expect(right.editor.getText("t")).toBe("ONE\r\ntwo\r\n");
    expect(right.editor.getViewState("t").selection).toEqual({ anchor: 5, head: 6 });
    expect(() => left.editor.getText("t")).toThrow(/no editor document/);
    expect(left.root.querySelector(".cm-content")?.textContent).toBe("");
    changed.length = 0;
    right.editor.undo();
    expect(right.editor.getText("t")).toBe("one\r\ntwo\r\n");
    expect(changed).toEqual(["t"]);
  });

  it("follows the settings of the editor it is in", () => {
    const left = editorIn();
    const right = editorIn();
    right.editor.applySettings({ ...DEFAULT_SETTINGS, lineNumbers: false });
    left.editor.open("t", "text", "a.txt", null);
    right.editor.attach("t", left.editor.detach("t"));
    right.editor.show("t");
    expect(right.root.querySelector(".cm-lineNumbers")).toBeNull();
    right.editor.applySettings(DEFAULT_SETTINGS);
    expect(right.root.querySelector(".cm-lineNumbers")).not.toBeNull();
  });

  it("gets its language even if that was still loading", async () => {
    const left = editorIn();
    const right = editorIn();
    left.editor.open("t", "const a = 1;", "a.ts", null);
    right.editor.attach("t", left.editor.detach("t"));
    right.editor.show("t");
    await vi.waitFor(() => expect(right.editor.getStatus("t")?.language).toBe("TypeScript"));
  });

  it("moves bytes to the other editor's hex view", () => {
    const left = editorIn();
    const right = editorIn();
    left.editor.open("b", "\0\x01", "a.bin", null, false, true);
    left.editor.show("b");
    right.editor.attach("b", left.editor.detach("b"));
    right.editor.show("b");
    expect(right.root.classList.contains("hex-shown")).toBe(true);
    expect(left.root.classList.contains("hex-shown")).toBe(false);
    expect(right.editor.getText("b")).toBe("\0\x01");
  });
});
