import { describe, expect, it } from "vitest";

import { fileIcon } from "./fileicons";

describe("fileIcon", () => {
  it("picks an icon by extension, ignoring case", () => {
    expect(fileIcon("main.ts")).toEqual({ shape: "code", color: "blue" });
    expect(fileIcon("App.JSX")).toEqual({ shape: "code", color: "yellow" });
    expect(fileIcon("lib.rs")).toEqual({ shape: "code", color: "orange" });
    expect(fileIcon("index.html").shape).toBe("markup");
    expect(fileIcon("data.json").shape).toBe("data");
    expect(fileIcon("notes.md").shape).toBe("text");
    expect(fileIcon("logo.png").shape).toBe("image");
    expect(fileIcon("release.tar.gz").shape).toBe("archive");
  });

  it("knows some files by name", () => {
    expect(fileIcon("Cargo.toml")).toEqual({ shape: "config", color: "orange" });
    expect(fileIcon("Makefile").shape).toBe("config");
    expect(fileIcon("LICENSE").shape).toBe("text");
  });

  it("treats dotfiles as configuration", () => {
    expect(fileIcon(".gitignore").shape).toBe("config");
    expect(fileIcon(".eslintrc.json").shape).toBe("data");
  });

  it("falls back to a plain file", () => {
    expect(fileIcon("binary")).toEqual({ shape: "file", color: "gray" });
    expect(fileIcon("archive.unknown")).toEqual({ shape: "file", color: "gray" });
  });
});
