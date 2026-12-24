// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
    expect(css).toMatch(/#editor\.hex-shown > \.cm-editor \{\s*display: none !important;/);
  });
});
