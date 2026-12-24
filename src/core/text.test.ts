import { describe, expect, it } from "vitest";

import {
  basename,
  dirname,
  detectLineEnding,
  diffRange,
  errorMessage,
  joinPath,
  normalizeNewlines,
  tabTitle,
} from "./text";

describe("detectLineEnding", () => {
  it.each([
    ["", "\n"],
    ["one line", "\n"],
    ["a\nb", "\n"],
    ["a\r\nb", "\r\n"],
    ["\nstarts with a break", "\n"],
    ["a\r\nb\nc", "\r\n"],
  ])("%j uses %j", (text, expected) => {
    expect(detectLineEnding(text)).toBe(expected);
  });
});

describe("basename", () => {
  it.each([
    ["/Users/me/notes.txt", "notes.txt"],
    ["C:\\work\\todo.md", "todo.md"],
    ["/Users/me/dir/", "dir"],
    ["plain.txt", "plain.txt"],
  ])("%s -> %s", (path, expected) => {
    expect(basename(path)).toBe(expected);
  });
});

describe("tabTitle", () => {
  it("names unsaved tabs Untitled", () => {
    expect(tabTitle(null)).toBe("Untitled");
    expect(tabTitle("/a/b.rs")).toBe("b.rs");
    expect(tabTitle("/a/b.rs", "ignored")).toBe("b.rs");
    expect(tabTitle(null, " \n\t\n")).toBe("Untitled");
  });

  it("names an unsaved tab after its first line that is not blank", () => {
    expect(tabTitle(null, "\n  \n  hello world \nmore")).toBe("hello world");
  });

  it("cuts a long first line to 20 characters and adds ...", () => {
    expect(tabTitle(null, "12345678901234567890")).toBe("12345678901234567890");
    expect(tabTitle(null, "123456789012345678901")).toBe("12345678901234567890...");
  });
});

describe("errorMessage", () => {
  it("reads backend errors, Errors and strings", () => {
    expect(errorMessage({ kind: "io", message: "disk full" })).toBe("disk full");
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(42)).toBe("42");
  });
});

describe("normalizeNewlines", () => {
  it("converts CRLF and CR to LF", () => {
    expect(normalizeNewlines("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });
});

describe("diffRange", () => {
  const apply = (before: string, after: string) => {
    const change = diffRange(before, after);
    return change === null
      ? before
      : before.slice(0, change.from) + change.insert + before.slice(change.to);
  };

  it.each([
    ["hello world", "hello brave world"],
    ["abc", "xbc"],
    ["abc", "abx"],
    ["aaaa", "aa"],
    ["", "new"],
    ["old", ""],
    ["same", "same"],
  ])("%j -> %j", (before, after) => {
    expect(apply(before, after)).toBe(after);
  });

  it("only touches the part that changed", () => {
    expect(diffRange("line1\nline2\nline3", "line1\nLINE2\nline3")).toEqual({
      from: 6,
      to: 10,
      insert: "LINE",
    });
    expect(diffRange("x", "x")).toBeNull();
  });
});

describe("joinPath", () => {
  it.each([
    ["/Users/me/project", "src/app.ts", "/Users/me/project/src/app.ts"],
    ["/", "etc/hosts", "/etc/hosts"],
    ["C:\\work", "src/main.rs", "C:\\work\\src\\main.rs"],
  ])("%s + %s", (folder, relative, expected) => {
    expect(joinPath(folder, relative)).toBe(expected);
  });
});

describe("dirname", () => {
  it("is the folder part, or empty for a bare name", () => {
    expect(dirname("a/b/c.txt")).toBe("a/b");
    expect(dirname("c.txt")).toBe("");
    expect(dirname("a/c.txt")).toBe("a");
  });
});
